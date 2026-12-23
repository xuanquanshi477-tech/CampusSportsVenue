/*
 * Decompiled with CFR 0.152.
 * 
 * Could not load the following classes:
 *  lombok.Generated
 *  org.slf4j.Logger
 *  org.slf4j.LoggerFactory
 *  org.springframework.stereotype.Service
 */
package com.campus.sports.service.impl;

import com.campus.sports.common.BizException;
import com.campus.sports.common.ErrorCode;
import com.campus.sports.config.AppProperties;
import com.campus.sports.domain.dto.query.SlotQuery;
import com.campus.sports.domain.dto.vo.SlotDayVO;
import com.campus.sports.domain.dto.vo.SlotGenerateResult;
import com.campus.sports.domain.entity.ClosureRecord;
import com.campus.sports.domain.entity.Court;
import com.campus.sports.domain.entity.SlotTemplate;
import com.campus.sports.domain.entity.TimeSlot;
import com.campus.sports.domain.entity.Waitlist;
import com.campus.sports.mapper.ClosureMapper;
import com.campus.sports.mapper.SlotMapper;
import com.campus.sports.mapper.VenueMapper;
import com.campus.sports.mapper.WaitlistMapper;
import com.campus.sports.service.SlotService;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

@Service
public class SlotServiceImpl
implements SlotService {
    private static final Logger log = LoggerFactory.getLogger(SlotServiceImpl.class);
    private static final DateTimeFormatter HM = DateTimeFormatter.ofPattern("HH:mm");
    private final SlotMapper slotMapper;
    private final VenueMapper venueMapper;
    private final WaitlistMapper waitlistMapper;
    private final ClosureMapper closureMapper;
    private final AppProperties props;

    @Override
    public SlotDayVO queryDay(SlotQuery query, Long userId) {
        LocalDate today;
        LocalDate date = query.getDate() == null ? LocalDate.now() : query.getDate();
        if (date.isBefore(today = LocalDate.now())) {
            throw new BizException(ErrorCode.PARAM_INVALID, "\u4e0d\u80fd\u67e5\u8be2\u8fc7\u53bb\u7684\u65e5\u671f");
        }
        int generateDays = Math.max(1, this.props.getSlot().getGenerateDays());
        if (date.isAfter(today.plusDays((long)generateDays - 1L))) {
            throw new BizException(ErrorCode.PARAM_INVALID, "\u6700\u591a\u53ea\u80fd\u67e5\u8be2\u672a\u6765 " + generateDays + " \u5929");
        }
        HashMap<Long, Integer> waitCount = new HashMap<Long, Integer>();
        HashMap<Long, Waitlist> myWait = new HashMap<Long, Waitlist>();
        for (Waitlist waitlist : this.waitlistMapper.listActiveByDate(date)) {
            waitCount.merge(waitlist.getSlotId(), 1, Integer::sum);
            if (userId == null || !userId.equals(waitlist.getUserId())) continue;
            myWait.put(waitlist.getSlotId(), waitlist);
        }
        List<ClosureRecord> closures = this.closureMapper.listOverlapping(date, date);
        List<TimeSlot> list = this.slotMapper.listDayView(date, query.getVenueTypeId(), query.getSportId());
        LinkedHashMap<Long, SlotDayVO.CourtView> courtMap = new LinkedHashMap<Long, SlotDayVO.CourtView>();
        for (TimeSlot s : list) {
            SlotDayVO.CourtView cv = courtMap.computeIfAbsent(s.getCourtId(), k -> {
                SlotDayVO.CourtView v = new SlotDayVO.CourtView();
                v.setCourtId(s.getCourtId());
                v.setCourtNo(s.getCourtNo());
                v.setVenueTypeName(s.getVenueTypeName());
                v.setClosureReason(this.closureReasonAt(closures, s.getVenueTypeId(), s.getCourtId(), date));
                v.setSlots(new ArrayList<SlotDayVO.SlotView>());
                return v;
            });
            SlotDayVO.SlotView sv = new SlotDayVO.SlotView();
            sv.setSlotId(s.getSlotId());
            sv.setStartTime(s.getStartTime().format(HM));
            sv.setEndTime(s.getEndTime().format(HM));
            boolean started = s.getSlotDate() != null && s.getStartTime() != null && !LocalDateTime.now().isBefore(s.getSlotDate().atTime(s.getStartTime()));
            sv.setStatus(started && "FREE".equals(s.getStatus()) ? "EXPIRED" : s.getStatus());
            boolean bookable = "FREE".equals(s.getStatus());
            Waitlist mine = (Waitlist)myWait.get(s.getSlotId());
            if (mine != null) {
                sv.setMyWaitStatus(mine.getStatus().name());
                sv.setMyPosition(mine.getPosition());
            }
            if (!bookable) {
                sv.setWaitCount(waitCount.getOrDefault(s.getSlotId(), 0));
            }
            sv.setCanWait(!bookable && !"DISABLED".equals(s.getStatus()) && !"DEPRECATED".equals(s.getStatus()) && !started && mine == null);
            cv.getSlots().add(sv);
        }
        SlotDayVO vo = new SlotDayVO();
        vo.setDate(date);
        vo.setCourts(new ArrayList<SlotDayVO.CourtView>(courtMap.values()));
        return vo;
    }

    @Override
    public SlotGenerateResult generateSlots(LocalDate from, LocalDate to) {
        List<SlotTemplate> templates = this.venueMapper.listValidTemplates(from, to);
        if (templates.isEmpty()) {
            log.warn("\u6ca1\u6709\u751f\u6548\u7684\u65f6\u6bb5\u6a21\u677f\uff0c\u672a\u751f\u6210\u65f6\u6bb5 from={} to={}", (Object)from, (Object)to);
            return new SlotGenerateResult(0, 0);
        }
        List<ClosureRecord> closures = this.closureMapper.listOverlapping(from, to);
        int planned = 0;
        int inserted = 0;
        int disabledPlanned = 0;
        for (SlotTemplate t : templates) {
            List<Court> courts = this.venueMapper.listCourts(t.getVenueTypeId());
            if (courts.isEmpty()) continue;
            ArrayList<TimeSlot> batch = new ArrayList<TimeSlot>();
            LocalDate d = from;
            while (!d.isAfter(to)) {
                for (Court c : courts) {
                    boolean closed = this.closedAt(closures, t.getVenueTypeId(), c.getCourtId(), d);
                    LocalTime start = t.getOpenStart();
                    while (!start.plusMinutes(t.getSlotMinutes().intValue()).isAfter(t.getOpenEnd())) {
                        TimeSlot s = new TimeSlot();
                        s.setCourtId(c.getCourtId());
                        s.setSlotDate(d);
                        s.setStartTime(start);
                        s.setEndTime(start.plusMinutes(t.getSlotMinutes().intValue()));
                        s.setStatus(closed ? "DISABLED" : "FREE");
                        if (closed) {
                            ++disabledPlanned;
                        }
                        batch.add(s);
                        start = start.plusMinutes(t.getSlotMinutes().intValue());
                    }
                }
                d = d.plusDays(1L);
            }
            planned += batch.size();
            int size = 500;
            for (int i = 0; i < batch.size(); i += size) {
                List<TimeSlot> part = batch.subList(i, Math.min(i + size, batch.size()));
                inserted += this.slotMapper.batchInsertIgnore(part);
            }
        }
        log.info("\u65f6\u6bb5\u751f\u6210\u5b8c\u6210 from={} to={} \u8ba1\u5212={} \u65b0\u589e={} \u8df3\u8fc7={} \u5176\u4e2d\u505c\u7528={}\uff08{} \u6761\u505c\u7528\u8bb0\u5f55\uff09", new Object[]{from, to, planned, inserted, planned - inserted, disabledPlanned, closures.size()});
        return new SlotGenerateResult(planned, inserted);
    }

    private boolean closedAt(List<ClosureRecord> closures, Long venueTypeId, Long courtId, LocalDate d) {
        for (ClosureRecord c : closures) {
            if (!venueTypeId.equals(c.getVenueTypeId()) || c.getCourtId() != null && !c.getCourtId().equals(courtId) || d.isBefore(c.getStartDate()) || d.isAfter(c.getEndDate())) continue;
            return true;
        }
        return false;
    }

    private String closureReasonAt(List<ClosureRecord> closures, Long venueTypeId, Long courtId, LocalDate d) {
        for (ClosureRecord c : closures) {
            if (!venueTypeId.equals(c.getVenueTypeId())) continue;
            if (c.getCourtId() != null && !c.getCourtId().equals(courtId)) continue;
            if (d.isBefore(c.getStartDate()) || d.isAfter(c.getEndDate())) continue;
            return c.getReason();
        }
        return null;
    }

    public SlotServiceImpl(SlotMapper slotMapper, VenueMapper venueMapper, WaitlistMapper waitlistMapper, ClosureMapper closureMapper, AppProperties props) {
        this.slotMapper = slotMapper;
        this.venueMapper = venueMapper;
        this.waitlistMapper = waitlistMapper;
        this.closureMapper = closureMapper;
        this.props = props;
    }
}
