(() => {
  if (!auth.token()) return;
  const operator = auth.isAdmin();
  const title = operator ? '场馆运营副驾' : '场馆预约助手';
  const launcher = document.createElement('button');
  launcher.type = 'button';
  launcher.className = 'venue-agent-launch';
  if (operator) {
    launcher.classList.add('primary');
    launcher.textContent = '运营副驾';
  } else {
    launcher.classList.add('venue-agent-launch-mascot');
    const mascot = document.createElement('img');
    mascot.src = '/img/booking-assistant-football-mascot.png';
    mascot.alt = '';
    mascot.width = 96;
    mascot.height = 96;
    launcher.append(mascot, element('span', '预约助手', 'venue-agent-launch-label'));
  }
  launcher.setAttribute('aria-haspopup', 'dialog');
  launcher.setAttribute('aria-controls', 'venueAgent');

  const dialog = document.createElement('dialog');
  dialog.id = 'venueAgent';
  dialog.className = 'venue-agent';
  dialog.setAttribute('aria-labelledby', 'venueAgentTitle');
  dialog.innerHTML = [
    '<header class="venue-agent-header"><div><h2 id="venueAgentTitle"></h2>',
    '<p class="venue-agent-mode muted"></p></div>',
    '<button type="button" class="venue-agent-close">关闭</button></header>',
    '<div class="venue-agent-suggestions" aria-label="快捷提问"></div>',
    '<div class="venue-agent-history" role="log" aria-label="助手回复" aria-live="polite"></div>',
    '<p class="venue-agent-status" role="status"></p>',
    '<form class="venue-agent-form"><label for="venueAgentQuestion">向场馆助手提问</label>',
    '<div><textarea id="venueAgentQuestion" maxlength="1000" rows="2" required></textarea>',
    '<button type="submit" class="primary">发送</button></div></form>'
  ].join('');
  document.body.append(launcher, dialog);

  const heading = dialog.querySelector('h2');
  const mode = dialog.querySelector('.venue-agent-mode');
  const suggestions = dialog.querySelector('.venue-agent-suggestions');
  const history = dialog.querySelector('.venue-agent-history');
  const status = dialog.querySelector('.venue-agent-status');
  const form = dialog.querySelector('form');
  const input = form.querySelector('textarea');
  const send = form.querySelector('button');
  heading.textContent = title;
  input.placeholder = operator ? '想了解什么运营数据？' : '想在什么时候、哪里运动？';

  const examples = operator ? [
    '总结最近7天利用率和模拟营收',
    '明天雨天停用室外篮球场'
  ] : [
    '查明晚6点后羽毛球场的空闲时段',
    '帮我约明晚6点到8点羽毛球场，借两副球拍'
  ];
  for (const question of examples) {
    const button = element('button', question);
    button.type = 'button';
    button.addEventListener('click', () => {
      input.value = question;
      input.focus();
    });
    suggestions.append(button);
  }

  launcher.addEventListener('click', async () => {
    dialog.showModal();
    input.focus();
    try {
      const health = await api.get('/agent/status', { silent: true });
      mode.textContent = {
        LOCAL: '本地演示模式',
        CLOUD: '已配置云端意图解析',
        OFFLINE: '助手服务暂未启动'
      }[health.plannerMode] || '';
    } catch (error) {
      mode.textContent = '暂时无法检查助手服务';
    }
  });

  dialog.querySelector('.venue-agent-close').onclick = () => dialog.close();
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const question = input.value.trim();
    if (!question || send.disabled) return;
    const prompt = element('p', question, 'venue-agent-question');
    history.append(prompt);
    history.scrollTop = history.scrollHeight;
    input.value = '';
    send.disabled = true;
    status.textContent = '正在查询…';
    try {
      const answer = await api.post('/agent/chat', { message: question }, { silent: true });
      const reply = element('article', '', 'venue-agent-reply');
      reply.append(element('p', answer.reply));
      for (const choice of answer.choices || []) reply.append(choiceCard(choice, reply));
      if (answer.report) reply.append(reportCard(answer.report));
      if (answer.closureDraft) reply.append(draftCard(answer.closureDraft));
      history.append(reply);
      reply.scrollIntoView({ block: 'nearest' });
      status.textContent = '';
    } catch (error) {
      status.textContent = error.message || '暂时无法查询，请重试。';
      if (!input.value) input.value = question;
    } finally {
      send.disabled = false;
    }
  });

  function choiceCard(choice, reply) {
    const card = element('section', '', 'venue-agent-card');
    card.append(element('h3', choice.venue + ' ' + choice.court),
      element('p', choice.date + '  ' + choice.start + '–' + choice.end, 'num'),
      element('p', Number(choice.amount) > 0 ? '预计模拟支付 ' + money(choice.amount) : '免费', 'venue-agent-price'));
    if (choice.equipment) card.append(element('p', choice.equipment.name + ' × ' + choice.equipment.quantity));
    if (!choice.actionId) return card;
    const actions = element('div', '', 'venue-agent-actions');
    const approve = element('button', '确认预约', 'primary');
    const decline = element('button', '放弃');
    approve.type = decline.type = 'button';
    actions.append(approve, decline);
    card.append(actions);
    approve.onclick = () => confirm(true);
    decline.onclick = () => confirm(false);

    async function confirm(approved) {
      if (approve.disabled || reply.dataset.confirming === 'true') return;
      reply.dataset.confirming = 'true';
      for (const button of reply.querySelectorAll('button')) button.disabled = true;
      let completed = false;
      try {
        const outcome = await api.post('/agent/confirm', {
          actionId: choice.actionId, approve: approved
        }, { silent: true });
        if (!outcome.executed) {
          actions.replaceChildren(element('p', '已放弃这张确认卡。'));
        } else {
          completed = true;
          actions.replaceChildren(element('p', '已提交预约。'));
          dialog.close();
          refreshBookingViews();
          if (outcome.uiHint === 'MOCK_PAY') ui.showMockPay(outcome.reservation, refreshBookingViews);
          if (outcome.uiHint === 'SHOW_QR') ui.showQr(outcome.reservation);
        }
      } catch (error) {
        status.textContent = error.message || '提交结果未确认，请重试。';
      } finally {
        delete reply.dataset.confirming;
        if (!completed) {
          for (const button of reply.querySelectorAll('button')) button.disabled = false;
        }
      }
    }
    return card;
  }

  function reportCard(report) {
    const card = element('section', '', 'venue-agent-card');
    card.append(element('h3', report.from + ' 至 ' + report.to, 'num'));
    const values = [
      ['预约数', report.reservationCount],
      ['核销率', percent(report.checkinRate)],
      ['账面利用率', percent(report.bookedRatio)],
      ['真实利用率', percent(report.realRatio)],
      ['模拟净营收', money(report.netRevenue)]
    ];
    const table = element('dl', '', 'venue-agent-metrics');
    for (const [label, value] of values) table.append(element('dt', label), element('dd', value, 'num'));
    card.append(table);
    return card;
  }

  function draftCard(draft) {
    const card = element('section', '', 'venue-agent-card venue-agent-draft');
    card.append(element('h3', '停用草稿 · ' + draft.venue + (draft.court ? ' ' + draft.court : '')),
      element('p', draft.date + ' 全天', 'num'),
      element('p', '原因：' + draft.reason),
      element('p', '涉及 ' + draft.courts + ' 块场地，' + draft.occupiedSlots + ' 个已占用时段'),
      element('p', '草稿尚未执行。', 'muted'));
    return card;
  }

  function element(tag, content, className) {
    const el = document.createElement(tag);
    el.textContent = content == null ? '' : String(content);
    if (className) el.className = className;
    return el;
  }

  function percent(value) {
    return value == null ? '—' : (Number(value) * 100).toFixed(1) + '%';
  }

  function money(value) {
    return '¥' + Number(value).toFixed(2);
  }

  function refreshBookingViews() {
    document.dispatchEvent(new Event('venue-agent-reservation'));
  }
})();
