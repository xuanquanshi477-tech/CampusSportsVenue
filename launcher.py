"""Windows launcher for the isolated campus venue demonstration."""
import ctypes
import hashlib
import json
import msvcrt
import os
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import webbrowser
import zipfile
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from ctypes import wintypes
from pathlib import Path

kernel = ctypes.WinDLL("kernel32", use_last_error=True)
kernel.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
kernel.OpenProcess.restype = wintypes.HANDLE
kernel.CloseHandle.argtypes = (wintypes.HANDLE,)
kernel.CloseHandle.restype = wintypes.BOOL
kernel.GetProcessTimes.argtypes = (wintypes.HANDLE,) + (ctypes.POINTER(wintypes.FILETIME),) * 4
kernel.GetProcessTimes.restype = wintypes.BOOL
kernel.QueryFullProcessImageNameW.argtypes = (
    wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)
)
kernel.QueryFullProcessImageNameW.restype = wintypes.BOOL
kernel.TerminateProcess.argtypes = (wintypes.HANDLE, wintypes.UINT)
kernel.TerminateProcess.restype = wintypes.BOOL
kernel.GetShortPathNameW.argtypes = (wintypes.LPCWSTR, wintypes.LPWSTR, wintypes.DWORD)
kernel.GetShortPathNameW.restype = wintypes.DWORD


def resolve_state_dir(instance):
    base = Path(os.environ["LOCALAPPDATA"]) / "CampusSportsVenue" / instance
    if str(base).isascii():
        return base
    base.mkdir(parents=True, exist_ok=True)
    short = ctypes.create_unicode_buffer(32768)
    length = kernel.GetShortPathNameW(str(base), short, 32768)
    if length > 0 and short.value.isascii():
        return Path(short.value)
    public_dir = os.environ.get("PUBLIC", "")
    if public_dir and public_dir.isascii():
        user_tag = hashlib.sha256(
            os.path.normcase(os.environ.get("LOCALAPPDATA", "")).encode("utf-8")
        ).hexdigest()[:10]
        return Path(public_dir) / "CampusSportsVenue" / f"{user_tag}-{instance}"
    return base


ROOT = Path(__file__).resolve().parent
INSTANCE = hashlib.sha256(os.path.normcase(str(ROOT)).encode("utf-8")).hexdigest()[:16]
STATE = resolve_state_dir(INSTANCE)
LOGS = STATE / "logs"
STATE.mkdir(parents=True, exist_ok=True)
LOGS.mkdir(exist_ok=True)
CONFIG = STATE / "local-settings.json"
RUNNING = STATE / "running.json"
HIDDEN = subprocess.CREATE_NO_WINDOW
PYTHON = ROOT / "runtime" / "python" / "python.exe"
DEPENDENCIES = json.loads((ROOT / "runtime-lock.json").read_text(encoding="utf-8"))
MYSQL, TEMURIN = DEPENDENCIES["mysql"], DEPENDENCIES["java"]
JAVA_HOME = STATE / TEMURIN["directory"]
JAVA = JAVA_HOME / "bin" / "java.exe"
MYSQL_HOME = STATE / MYSQL["directory"]
MYSQL_SERVER = MYSQL_HOME / "bin" / "mysqld.exe"


@contextmanager
def exclusive_launcher():
    with (STATE / "launcher.lock").open("a+b") as lock:
        if lock.tell() == 0:
            lock.write(b"\0")
        lock.flush()
        lock.seek(0)
        try:
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as error:
            raise RuntimeError("Another launcher is starting or stopping the demo.") from error
        try:
            yield
        finally:
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)


def get_json(path):
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}


def save_json(path, data):
    staged = path.with_suffix(".tmp")
    staged.write_text(json.dumps(data), encoding="utf-8")
    staged.replace(path)


def fingerprint(handle):
    stamps = [wintypes.FILETIME() for _ in range(4)]
    if not kernel.GetProcessTimes(handle, *(ctypes.byref(stamp) for stamp in stamps)):
        return None
    size = wintypes.DWORD(32768)
    buffer = ctypes.create_unicode_buffer(size.value)
    if not kernel.QueryFullProcessImageNameW(handle, 0, buffer, ctypes.byref(size)):
        return None
    return {"started": (stamps[0].dwHighDateTime << 32) | stamps[0].dwLowDateTime,
            "image": os.path.normcase(buffer.value)}


def record(process):
    handle = kernel.OpenProcess(0x1000, False, process.pid)
    if not handle:
        raise RuntimeError("Could not identify a child process. See the startup log.")
    try:
        signature = fingerprint(handle)
    finally:
        kernel.CloseHandle(handle)
    if not signature:
        raise RuntimeError("A child process closed during startup. See the startup log.")
    return {"pid": process.pid, **signature}


def own_handle(process, terminate=False):
    if not process:
        return None
    handle = kernel.OpenProcess(0x1000 | (1 if terminate else 0), False, process["pid"])
    if not handle:
        return None
    if fingerprint(handle) == {k: process[k] for k in ("started", "image")}:
        return handle
    kernel.CloseHandle(handle)
    return None


def running(process):
    handle = own_handle(process)
    if not handle:
        return False
    kernel.CloseHandle(handle)
    return True


def stop_child(process):
    handle = own_handle(process, terminate=True)
    if handle:
        try:
            kernel.TerminateProcess(handle, 0)
        finally:
            kernel.CloseHandle(handle)


def free_port(preferred):
    for port in [preferred, 0]:
        try:
            with socket.socket() as sock:
                sock.bind(("127.0.0.1", port))
                return sock.getsockname()[1]
        except OSError:
            continue
    raise RuntimeError("No local port is available.")


def download(urls, target, sha256=None):
    for url in urls:
        try:
            with urllib.request.urlopen(url, timeout=90) as response, target.open("wb") as dest:
                shutil.copyfileobj(response, dest, length=1024 * 1024)
            if sha256:
                with target.open("rb") as data:
                    if hashlib.file_digest(data, "sha256").hexdigest() != sha256:
                        raise ValueError("Unexpected SHA-256 for the official download.")
            return
        except (OSError, ValueError):
            continue
    raise RuntimeError("The official runtime download failed. Check internet access and retry.")


def hash_matches(path, expected):
    if not path.is_file():
        return False
    with path.open("rb") as data:
        return hashlib.file_digest(data, "sha256").hexdigest() == expected


def download_archive(manifest, cache, label):
    expected_hash = manifest["sha256"]
    if hash_matches(cache, expected_hash):
        return
    size = manifest["size"]
    block = 8 * 1024 * 1024
    with tempfile.TemporaryDirectory(dir=STATE, prefix="download-") as folder:
        folder = Path(folder)

        def range_file(start):
            end = min(start + block, size) - 1
            expected_range = f"bytes {start}-{end}/{size}"
            part = folder / f"{start:012}.part"
            for attempt in range(2):
                for url in manifest["urls"]:
                    try:
                        request = urllib.request.Request(url, headers={"Range": f"bytes={start}-{end}"})
                        with urllib.request.urlopen(request, timeout=60) as response:
                            if response.headers.get("Content-Range") != expected_range:
                                continue
                            with part.open("wb") as target:
                                shutil.copyfileobj(response, target, length=1024 * 1024)
                        if part.stat().st_size == end - start + 1:
                            return part
                    except OSError:
                        continue
            raise RuntimeError("The download server did not return the requested segment.")

        combined = folder / "runtime.zip"
        try:
            with ThreadPoolExecutor(max_workers=8) as pool, combined.open("wb") as target:
                for index, part in enumerate(pool.map(range_file, range(0, size, block))):
                    with part.open("rb") as source:
                        shutil.copyfileobj(source, target, length=1024 * 1024)
                    if index % 3 == 0 or target.tell() == size:
                        print(f"{label}: {target.tell() // 1048576}/{size // 1048576} MB", flush=True)
            if not hash_matches(combined, expected_hash):
                raise RuntimeError("The downloaded archive did not match the locked checksum.")
        except RuntimeError:
            download(manifest["urls"], combined, expected_hash)
        combined.replace(cache)


def check_windows_runtime():
    try:
        for name in ("msvcp140.dll", "vcruntime140_1.dll"):
            ctypes.WinDLL(name)
        return
    except OSError:
        pass

    print("Windows requires the Microsoft Visual C++ runtime. Confirm installation if prompted.", flush=True)
    installer = STATE / "VC_redist.x64.exe"
    download(["https://aka.ms/vs/17/release/vc_redist.x64.exe"], installer)
    environment = dict(os.environ, VENUE_RUNTIME_INSTALLER=str(installer))
    check = subprocess.run(["powershell.exe", "-NoProfile", "-Command",
                            "$s=Get-AuthenticodeSignature -LiteralPath $env:VENUE_RUNTIME_INSTALLER; "
                            "if($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notmatch 'CN=Microsoft Corporation') {exit 1}"],
                           env=environment, creationflags=HIDDEN)
    if check.returncode:
        raise RuntimeError("The Microsoft installer signature could not be verified.")
    result = subprocess.run([str(installer), "/install", "/passive", "/norestart"])
    if result.returncode in (1641, 3010):
        raise RuntimeError("Microsoft requires a reboot. Restart Windows and open Start.bat again.")
    if result.returncode != 0:
        raise RuntimeError("Microsoft Visual C++ installation did not complete.")


def install_runtime(label, manifest, destination, executable):
    if executable.is_file():
        return
    cache = STATE / "downloads"
    cache.mkdir(exist_ok=True)
    archive = cache / manifest["archive"]
    print(f"First startup: preparing {label}...", flush=True)
    download_archive(manifest, archive, label)
    print(f"Unpacking the verified {label} archive...", flush=True)
    with tempfile.TemporaryDirectory(dir=STATE, prefix="runtime-setup-") as name:
        folder = Path(name)
        with zipfile.ZipFile(archive) as package:
            if manifest is MYSQL:
                members = [entry for entry in package.infolist() if mysql_file_required(entry.filename)]
                package.extractall(folder, members)
            else:
                package.extractall(folder)
        extracted = folder / manifest["directory"]
        if not (extracted / executable.relative_to(destination)).is_file():
            raise RuntimeError(f"The verified {label} archive has an unexpected layout.")
        extracted.rename(destination)
    archive.unlink()


def mysql_file_required(path):
    parts = path.strip("/").split("/")[1:]
    if not parts:
        return False
    name = parts[-1].lower()
    if len(parts) == 1:
        return name.startswith(("license", "readme"))
    if parts[0] == "share" or (parts[0] == "lib" and parts[1] in {"plugin", "private"}):
        return "debug" not in parts
    return parts[0] == "bin" and (
        name in {"mysqld.exe", "mysql.exe", "mysqladmin.exe"}
        or (name.endswith(".dll") and "-debug" not in name)
    )


def child(label, args, env=None):
    with (LOGS / f"{label}.log").open("ab") as log:
        return subprocess.Popen([str(arg) for arg in args], cwd=STATE, stdout=log, stderr=subprocess.STDOUT,
                                env=env, creationflags=HIDDEN)


def mysql_client(port, user, password, args, *, data=None, admin=False):
    exe = "mysqladmin.exe" if admin else "mysql.exe"
    args = [str(MYSQL_HOME / "bin" / exe), "--no-defaults", "--protocol=tcp", "--host=127.0.0.1",
            "--connect-timeout=2", f"--port={port}", f"--user={user}", *args]
    return subprocess.run(args, input=data, capture_output=True, env=dict(os.environ, MYSQL_PWD=password),
                          creationflags=HIDDEN, timeout=30)


def await_ready(process, probe, label, seconds=50):
    limit = time.monotonic() + seconds
    while process.poll() is None and time.monotonic() < limit:
        try:
            if probe():
                return
        except (OSError, ValueError):
            pass
        time.sleep(0.3)
    raise RuntimeError(f"{label} did not become ready. See {LOGS}.")


def http_json(port, path, *, body=None, token=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    request = urllib.request.Request(f"http://127.0.0.1:{port}{path}",
                                     data=json.dumps(body).encode() if body is not None else None,
                                     headers=headers)
    with urllib.request.urlopen(request, timeout=5) as response:
        return json.load(response)


def config():
    saved = get_json(CONFIG)
    if not saved:
        saved = {"root": secrets.token_hex(24), "app": secrets.token_hex(24), "token": secrets.token_urlsafe(48)}
        save_json(CONFIG, saved)
    return saved


def prepare_database():
    datadir = STATE / "mysql-data"
    if datadir.is_dir():
        return datadir

    staging = STATE / ("mysql-init-" + secrets.token_hex(8))
    process = child("mysql-init", [MYSQL_SERVER, "--no-defaults", "--initialize-insecure",
                                    f"--basedir={MYSQL_HOME}", f"--datadir={staging}",
                                    f"--plugin-dir={MYSQL_HOME / 'lib' / 'plugin'}", "--console"])
    if process.wait(timeout=100) != 0:
        raise RuntimeError(f"Could not initialize the local database. See {LOGS}.")
    staging.rename(datadir)
    return datadir


def bootstrap_sql(settings):
    path = STATE / "session-bootstrap.sql"
    path.write_text(
        "CREATE DATABASE IF NOT EXISTS sports_venue CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;\n"
        f"CREATE USER IF NOT EXISTS 'venue_app'@'localhost' IDENTIFIED BY '{settings['app']}';\n"
        f"ALTER USER 'venue_app'@'localhost' IDENTIFIED BY '{settings['app']}';\n"
        "GRANT SELECT, INSERT, UPDATE, DELETE ON sports_venue.* TO 'venue_app'@'localhost';\n"
        f"ALTER USER 'root'@'localhost' IDENTIFIED BY '{settings['root']}';\n", encoding="ascii"
    )
    return path


def seed_if_needed(settings, port):
    marker = STATE / "schema-installed"
    if marker.exists():
        return
    for name in ("schema.sql", "data.sql"):
        data = (ROOT / "db" / name).read_bytes()
        result = mysql_client(port, "root", settings["root"],
                              ["--default-character-set=utf8mb4", "--batch", "sports_venue"], data=data)
        if result.returncode:
            (LOGS / "database-seed.log").write_bytes(result.stderr)
            raise RuntimeError(f"Could not initialize demo data. See {LOGS}.")
    marker.touch()


def wait_exit(process, seconds=25):
    limit = time.monotonic() + seconds
    while running(process) and time.monotonic() < limit:
        time.sleep(0.2)
    return not running(process)


def stop(settings, state):
    stop_child(state.get("app"))
    stop_child(state.get("agent"))
    if running(state.get("mysql")):
        result = mysql_client(state["mysql_port"], "root", settings["root"], ["shutdown"], admin=True)
        if result.returncode and running(state.get("mysql")):
            raise RuntimeError(f"MySQL could not shut down cleanly. See {LOGS}.")
        if not wait_exit(state.get("mysql"), seconds=25):
            raise RuntimeError(f"MySQL did not finish shutting down in time. See {LOGS}.")
    wait_exit(state.get("app"), seconds=10)
    wait_exit(state.get("agent"), seconds=10)
    if RUNNING.exists():
        RUNNING.unlink()


def open_site(port, no_browser):
    url = f"http://127.0.0.1:{port}/login.html"
    print(f"Campus Sports Venue is ready at {url}", flush=True)
    if not no_browser:
        webbrowser.open(url)


def start(no_browser):
    settings = config()
    previous = get_json(RUNNING)
    if previous:
        if all(running(previous.get(name)) for name in ("app", "agent", "mysql")):
            try:
                if http_json(previous["web_port"], "/api/health").get("code") == 0:
                    return open_site(previous["web_port"], no_browser)
            except (OSError, ValueError):
                pass
        stop(settings, previous)

    if not MYSQL_SERVER.is_file():
        check_windows_runtime()
    install_runtime("Java", TEMURIN, JAVA_HOME, JAVA)
    install_runtime("MySQL", MYSQL, MYSQL_HOME, MYSQL_SERVER)
    datadir = prepare_database()
    state = {"mysql_port": free_port(23306), "agent_port": free_port(18083), "web_port": free_port(8082)}
    init_file = bootstrap_sql(settings)
    started = []
    try:
        db = child("mysql", [MYSQL_SERVER, "--no-defaults", f"--basedir={MYSQL_HOME}", f"--datadir={datadir}",
                             f"--plugin-dir={MYSQL_HOME / 'lib' / 'plugin'}", "--console",
                             f"--port={state['mysql_port']}", "--bind-address=127.0.0.1", "--mysqlx=OFF",
                             "--default-time-zone=+08:00", f"--init-file={init_file}"])
        started.append(db)
        state["mysql"] = record(db)
        save_json(RUNNING, state)
        await_ready(db, lambda: mysql_client(state["mysql_port"], "root", settings["root"],
                    ["--execute=SELECT 1"]).returncode == 0, "MySQL")
        if init_file.is_file():
            init_file.unlink()
        seed_if_needed(settings, state["mysql_port"])

        local_env = dict(os.environ)
        for name in ("LLM_API_KEY", "LLM_BASE_URL", "DASHSCOPE_API_KEY", "OPENAI_API_KEY"):
            local_env.pop(name, None)
        agent = child("agent", [PYTHON, "-m", "uvicorn", "main:app",
                                 "--app-dir", ROOT / "agent", "--host", "127.0.0.1",
                                 "--port", state["agent_port"]], local_env)
        started.append(agent)
        state["agent"] = record(agent)
        save_json(RUNNING, state)
        await_ready(agent, lambda: http_json(state["agent_port"], "/health").get("plannerMode") == "LOCAL", "Agent")

        java_env = dict(os.environ, DB_USER="venue_app", DB_PASSWORD=settings["app"],
                        DB_URL=f"jdbc:mysql://127.0.0.1:{state['mysql_port']}/sports_venue"
                               "?characterEncoding=UTF-8&serverTimezone=Asia/Shanghai"
                               "&allowPublicKeyRetrieval=true&sslMode=DISABLED",
                        TOKEN_SECRET=settings["token"],
                        AGENT_PLANNER_URL=f"http://127.0.0.1:{state['agent_port']}", DEV_LOGIN_ENABLED="false")
        java = child("app", [JAVA, "-Xms64m", "-Xmx512m", "-Dfile.encoding=UTF-8", "-jar",
                              ROOT / "app" / "sports-venue.jar", "--server.address=127.0.0.1",
                              f"--server.port={state['web_port']}", "--spring.profiles.active=delivery",
                              f"--logging.file.name={LOGS / 'spring.log'}"], java_env)
        started.append(java)
        state["app"] = record(java)
        save_json(RUNNING, state)
        await_ready(java, lambda: http_json(state["web_port"], "/api/health").get("code") == 0, "Campus Sports Venue", 70)
        slots_ready = STATE / "initial-slots-generated"
        if not slots_ready.exists():
            auth = http_json(state["web_port"], "/api/auth/login", body={"account": "A1001", "password": "123456"})
            if auth.get("code") != 0:
                raise RuntimeError("Could not initialize demo slots.")
            created = http_json(state["web_port"], "/api/admin/slots/generate", body={}, token=auth["data"]["token"])
            if created.get("code") != 0:
                raise RuntimeError("Could not initialize demo slots.")
            slots_ready.touch()
    except BaseException:
        try:
            stop(settings, state)
        except (OSError, RuntimeError):
            pass
        for proc in reversed(started):
            if proc.poll() is None:
                proc.terminate()
        raise
    finally:
        if init_file.is_file():
            init_file.unlink()
    open_site(state["web_port"], no_browser)


if __name__ == "__main__":
    try:
        with exclusive_launcher():
            if len(sys.argv) > 1 and sys.argv[1] == "stop":
                if RUNNING.exists():
                    stop(config(), get_json(RUNNING))
                print("Campus Sports Venue has stopped.")
            else:
                start("--no-browser" in sys.argv)
    except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as error:
        print(f"Startup or shutdown failed: {error}", file=sys.stderr)
        print(f"Logs: {LOGS}", file=sys.stderr)
        sys.exit(1)
