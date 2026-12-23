/*
 * Decompiled with CFR 0.152.
 * 
 * Could not load the following classes:
 *  lombok.Generated
 *  org.slf4j.Logger
 *  org.slf4j.LoggerFactory
 *  org.springframework.beans.factory.annotation.Autowired
 *  org.springframework.stereotype.Service
 *  org.springframework.transaction.annotation.Transactional
 *  org.springframework.util.StringUtils
 */
package com.campus.sports.service.impl;

import com.campus.sports.common.BizException;
import com.campus.sports.common.ErrorCode;
import com.campus.sports.config.AppProperties;
import com.campus.sports.domain.dto.cmd.CreateClosureCmd;
import com.campus.sports.domain.dto.vo.ClosureResultVO;
import com.campus.sports.domain.entity.ClosureRecord;
import com.campus.sports.domain.entity.Court;
import com.campus.sports.domain.entity.TimeSlot;
import com.campus.sports.domain.entity.VenueType;
import com.campus.sports.domain.enums.ClosureStatus;
import com.campus.sports.domain.enums.NoticeType;
import com.campus.sports.domain.enums.SlotStatus;
import com.campus.sports.infrastructure.tx.TxRunner;
import com.campus.sports.mapper.ClosureMapper;
import com.campus.sports.mapper.ReservationMapper;
import com.campus.sports.mapper.SlotMapper;
import com.campus.sports.mapper.VenueMapper;
import com.campus.sports.service.ClosureService;
import com.campus.sports.service.EquipmentService;
import com.campus.sports.service.NotificationService;
import com.campus.sports.service.PaymentService;
import com.campus.sports.service.WaitlistService;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

@Service
public class ClosureServiceImpl
implements ClosureService {
    private static final Logger log = LoggerFactory.getLogger(ClosureServiceImpl.class);
    private static final DateTimeFormatter HM = DateTimeFormatter.ofPattern("HH:mm");
    private static final DateTimeFormatter MD = DateTimeFormatter.ofPattern("MM-dd");
    private final ClosureMapper closureMapper;
    private final SlotMapper slotMapper;
    private final ReservationMapper reservationMapper;
    private final VenueMapper venueMapper;
    private final WaitlistService waitlistService;
    private final NotificationService notificationService;
    private final AppProperties props;
    private final TxRunner txRunner;
    private PaymentService paymentService;
    private EquipmentService equipmentService;

    @Autowired(required=false)
    public void setPaymentService(PaymentService paymentService) {
        this.paymentService = paymentService;
    }

    @Autowired(required=false)
    public void setEquipmentService(EquipmentService equipmentService) {
        this.equipmentService = equipmentService;
    }

    @Override
    @Transactional(rollbackFor={Exception.class})
    public ClosureResultVO create(CreateClosureCmd cmd, Long operatorId) {
        boolean release;
        LocalDate today = LocalDate.now();
        LocalDate start = cmd.getStartDate();
        LocalDate end = cmd.getEndDate();
        if (end.isBefore(start)) {
            throw new BizException(ErrorCode.PARAM_INVALID, "\u7ed3\u675f\u65e5\u671f\u4e0d\u80fd\u65e9\u4e8e\u5f00\u59cb\u65e5\u671f");
        }
        int minLead = this.props.getClosure().getMinLeadDays();
        if (minLead > 0 && start.isBefore(today.plusDays(minLead))) {
            throw new BizException(ErrorCode.PARAM_INVALID, "\u505c\u7528\u9700\u8981\u63d0\u524d " + minLead + " \u5929\u7533\u8bf7\uff0c\u6700\u65e9\u53ea\u80fd\u4ece " + String.valueOf(today.plusDays(minLead)) + " \u5f00\u59cb");
        }
        if (start.isBefore(today)) {
            throw new BizException(ErrorCode.PARAM_INVALID, "\u4e0d\u80fd\u505c\u7528\u5df2\u7ecf\u8fc7\u53bb\u7684\u65e5\u671f");
        }
        long days = ChronoUnit.DAYS.between(start, end) + 1L;
        if (days > (long)this.props.getClosure().getMaxDays()) {
            throw new BizException(ErrorCode.PARAM_INVALID, "\u5355\u6b21\u505c\u7528\u4e0d\u80fd\u8d85\u8fc7 " + this.props.getClosure().getMaxDays() + " \u5929");
        }
        VenueType venueType = this.venueMapper.getVenueType(cmd.getVenueTypeId());
        if (venueType == null) {
            throw new BizException(ErrorCode.NOT_FOUND, "\u573a\u5730\u7c7b\u578b\u4e0d\u5b58\u5728");
        }
        if (cmd.getCourtId() != null) {
            Court court = this.venueMapper.getCourt(cmd.getCourtId());
            if (court == null) {
                throw new BizException(ErrorCode.NOT_FOUND, "\u573a\u5730\u4e0d\u5b58\u5728");
            }
            if (!cmd.getVenueTypeId().equals(court.getVenueTypeId())) {
                throw new BizException(ErrorCode.PARAM_INVALID, "\u6240\u9009\u573a\u5730\u4e0d\u5c5e\u4e8e\u8be5\u573a\u5730\u7c7b\u578b");
            }
        }
        List<TimeSlot> booked = this.slotMapper.listBookedInRange(cmd.getVenueTypeId(), cmd.getCourtId(), start, end);
        boolean bl = release = !"REJECT".equalsIgnoreCase(cmd.getConflictPolicy());
        if (!booked.isEmpty() && !release) {
            throw new BizException(ErrorCode.RULE_VIOLATED, "\u8be5\u8303\u56f4\u5185\u5df2\u6709 " + booked.size() + " \u4e2a\u65f6\u6bb5\u88ab\u9884\u7ea6\uff0c\u8bf7\u5148\u534f\u8c03\u6216\u6539\u7528\u81ea\u52a8\u91ca\u653e");
        }
        ClosureRecord rec = new ClosureRecord();
        rec.setVenueTypeId(cmd.getVenueTypeId());
        rec.setCourtId(cmd.getCourtId());
        rec.setStartDate(start);
        rec.setEndDate(end);
        rec.setReason(cmd.getReason().trim());
        rec.setOperatorId(operatorId);
        rec.setStatus(ClosureStatus.ACTIVE);
        rec.setVenueTypeName(venueType.getTypeName());
        this.closureMapper.insert(rec);
        int disabled = this.slotMapper.disableRange(cmd.getVenueTypeId(), cmd.getCourtId(), start, end);
        int deprecated = 0;
        int releasedRes = 0;
        LinkedHashMap<Long, List> byReservation = new LinkedHashMap<Long, List>();
        LinkedHashMap<Long, List<TimeSlot>> releasedByReservation = new LinkedHashMap<Long, List<TimeSlot>>();
        if (!booked.isEmpty()) {
            for (TimeSlot timeSlot : booked) {
                byReservation.computeIfAbsent(timeSlot.getReservationId(), k -> new ArrayList()).add(timeSlot);
            }
            ArrayList<Long> releasedSlotIds = new ArrayList<Long>();
            for (Map.Entry e : byReservation.entrySet()) {
                if (this.reservationMapper.markReleased((Long)e.getKey()) <= 0) continue;
                ++releasedRes;
                releasedByReservation.put((Long)e.getKey(), (List)e.getValue());
                for (TimeSlot s : (List<TimeSlot>)e.getValue()) {
                    releasedSlotIds.add(s.getSlotId());
                }
                if (this.paymentService != null) {
                    this.paymentService.refundOrClose((Long)e.getKey(), "\u573a\u5730\u505c\u7528\u81ea\u52a8\u6a21\u62df\u9000\u6b3e\uff1a" + rec.getReason());
                }
                if (this.equipmentService == null) continue;
                this.equipmentService.cancelByReservation((Long)e.getKey());
            }
            if (!releasedSlotIds.isEmpty()) {
                deprecated = this.slotMapper.markStatusByIds(releasedSlotIds, SlotStatus.DEPRECATED.name(), SlotStatus.BOOKED.name());
            }
        }
        HashSet<Long> touched = new HashSet<Long>();
        for (List<TimeSlot> list : releasedByReservation.values()) {
            for (TimeSlot s : list) {
                if (s.getUserId() == null) continue;
                touched.add(s.getUserId());
            }
        }
        int n = touched.size();
        if (Boolean.TRUE.equals(cmd.getNotifyUsers()) && !releasedByReservation.isEmpty()) {
            this.notifyAffected(releasedByReservation, cmd, rec);
        }
        ClosureResultVO vo = new ClosureResultVO();
        vo.setClosureId(rec.getClosureId());
        vo.setVenueTypeName(this.closureMapper.getById(rec.getClosureId()).getVenueTypeName());
        vo.setCourtNo(this.closureMapper.getById(rec.getClosureId()).getCourtNo());
        vo.setStartDate(start);
        vo.setEndDate(end);
        vo.setReason(rec.getReason());
        vo.setStatus(ClosureStatus.ACTIVE.name());
        vo.setDisabledSlots(disabled);
        vo.setDeprecatedSlots(deprecated);
        vo.setReleasedReservations(releasedRes);
        vo.setAffectedUsers(n);
        vo.setAffected(this.toItems(releasedByReservation));
        log.info("\u573a\u5730\u505c\u7528 closureId={} type={} court={} {}~{} \u505c\u7528 {} \u683c / \u4f5c\u5e9f {} \u683c / \u91ca\u653e {} \u7b14", new Object[]{rec.getClosureId(), cmd.getVenueTypeId(), cmd.getCourtId(), start, end, disabled, deprecated, releasedRes});
        return vo;
    }

    @Override
    public List<ClosureRecord> list(String status, int limit) {
        this.autoCloseExpired(200);
        return this.closureMapper.list(status, limit <= 0 ? 100 : Math.min(limit, 500));
    }

    @Override
    @Transactional(rollbackFor={Exception.class})
    public int close(Long closureId, Long operatorId) {
        int affected;
        ClosureRecord rec = this.closureMapper.getById(closureId);
        if (rec == null) {
            throw new BizException(ErrorCode.NOT_FOUND, "\u505c\u7528\u8bb0\u5f55\u4e0d\u5b58\u5728");
        }
        if (rec.getStatus() == ClosureStatus.CLOSED) {
            throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, "\u8be5\u505c\u7528\u8bb0\u5f55\u5df2\u7ed3\u675f");
        }
        LocalDate today = LocalDate.now();
        int restored = 0;
        if (!rec.getEndDate().isBefore(today)) {
            LocalDate from = rec.getStartDate().isBefore(today) ? today : rec.getStartDate();
            restored = this.slotMapper.restoreRange(rec.getVenueTypeId(), rec.getCourtId(), from, rec.getEndDate());
        }
        int n = affected = operatorId == null ? this.closureMapper.markClosedForce(closureId) : this.closureMapper.markClosed(closureId);
        if (affected == 0) {
            throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, "\u505c\u7528\u72b6\u6001\u5df2\u53d8\u5316\uff0c\u8bf7\u5237\u65b0");
        }
        log.info("\u505c\u7528\u7ed3\u675f closureId={} \u6062\u590d {} \u683c operator={}", new Object[]{closureId, restored, operatorId});
        return restored;
    }

    @Override
    public int autoCloseExpired(int limit) {
        List<Long> ids = this.closureMapper.listExpiredIds(LocalDate.now(), limit);
        int done = 0;
        for (Long id : ids) {
            try {
                Integer restored = this.txRunner.requiresNew(() -> this.close(id, null));
                if (restored == null) continue;
                ++done;
            }
            catch (Exception e) {
                log.error("\u505c\u7528\u5230\u671f\u6062\u590d\u5931\u8d25 closureId={}", (Object)id, (Object)e);
            }
        }
        return done;
    }

    private void notifyAffected(Map<Long, List<TimeSlot>> byReservation, CreateClosureCmd cmd, ClosureRecord rec) {
        HashSet<Long> notified = new HashSet<Long>();
        for (Map.Entry<Long, List<TimeSlot>> e : byReservation.entrySet()) {
            Long reservationId = e.getKey();
            Long userId = this.reservationMapper.getOwnerId(reservationId);
            if (userId == null) continue;
            List<TimeSlot> slots = e.getValue();
            TimeSlot first = slots.get(0);
            String court = this.pcourt(rec, first);
            if (!notified.add(userId)) continue;
            this.notificationService.send(userId, NoticeType.OFFLINE, "\u573a\u5730\u505c\u7528\uff0c\u9884\u7ea6\u5df2\u91ca\u653e", String.format("%s %s \u56e0\u300c%s\u300d\u4e8e %s ~ %s \u505c\u7528\uff0c\u4f60\u9884\u7ea6\u7684 %s %s \u5171 %d \u4e2a\u65f6\u6bb5\u5df2\u91ca\u653e\u3002\u672c\u6b21\u91ca\u653e\u4e0d\u6263\u4fe1\u7528\u5206\uff0c\u6b22\u8fce\u6539\u7ea6\u5176\u4ed6\u65f6\u6bb5\u3002", rec.getVenueTypeName() == null ? "\u573a\u5730" : rec.getVenueTypeName(), court, rec.getReason(), rec.getStartDate().format(MD), rec.getEndDate().format(MD), first.getSlotDate().format(MD), HM.format(first.getStartTime()) + "-" + HM.format(first.getEndTime()), slots.size()));
        }
    }

    private String pcourt(ClosureRecord rec, TimeSlot first) {
        if (rec.getCourtId() != null && StringUtils.hasText((String)first.getCourtNo())) {
            return first.getCourtNo();
        }
        return "\u8be5\u7c7b\u573a\u5730";
    }

    private List<ClosureResultVO.Item> toItems(Map<Long, List<TimeSlot>> byReservation) {
        ArrayList<ClosureResultVO.Item> items = new ArrayList<ClosureResultVO.Item>();
        for (Map.Entry<Long, List<TimeSlot>> e : byReservation.entrySet()) {
            for (TimeSlot s : e.getValue()) {
                ClosureResultVO.Item it = new ClosureResultVO.Item();
                it.setReservationId(e.getKey());
                it.setUserId(s.getUserId());
                it.setUsername(s.getUsername());
                it.setResType(s.getResType());
                it.setResStatus(s.getResStatus());
                it.setCourtNo(s.getCourtNo());
                it.setSlotDate(s.getSlotDate());
                if (s.getStartTime() != null && s.getEndTime() != null) {
                    it.setTimeRange(HM.format(s.getStartTime()) + "-" + HM.format(s.getEndTime()));
                }
                items.add(it);
            }
        }
        return items;
    }

    public ClosureServiceImpl(ClosureMapper closureMapper, SlotMapper slotMapper, ReservationMapper reservationMapper, VenueMapper venueMapper, WaitlistService waitlistService, NotificationService notificationService, AppProperties props, TxRunner txRunner) {
        this.closureMapper = closureMapper;
        this.slotMapper = slotMapper;
        this.reservationMapper = reservationMapper;
        this.venueMapper = venueMapper;
        this.waitlistService = waitlistService;
        this.notificationService = notificationService;
        this.props = props;
        this.txRunner = txRunner;
    }
}
