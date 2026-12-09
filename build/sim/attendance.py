# -*- coding: utf-8 -*-
"""人力运营域：班次/考勤组/排班/打卡/加班/请假/出差/培训/技能/证书（POP01-POP22）。

这个模块最容易写成"人人都全勤、加班都是整点、课程都叫课程一"的假数据，
所以设计上刻意做了几件事：

1. **排班不是全员全量**。真实系统里固定班/弹性班员工不产生逐日排班，
   只按考勤组默认班次判定出勤；只有轮班岗（审核/技术支持/SRE 值班）和
   需要留痕的打卡样本群才有 POP03 明细。行数下来了，业务上也说得通。
2. **打卡流水是抽样存储**。日汇总（POP05）覆盖约 1/4 员工全年工作日，
   原始打卡（POP04）只对其中约 1/4 再抽样——原始流水保留周期短、
   成本高，这是真实约束。两个集合同源生成，首次/末次打卡与工时严格对得上，
   群外的人只有汇总没有流水。
3. **单据先行**。请假、出差、加班单先落，再据此判定当日考勤结论；
   顺序反了就会出现"请假当天还满勤""加班没有审批单"。
4. **迟到与加班靠分布**。到岗时间服从以班次开始为均值的高斯，宽限阈值内不算迟到；
   加班单的结束时刻就是打卡晚走时刻；月度总工时封顶 230 小时（合规上限）。
5. **培训不是走过场**。课程名是真实课程，通过率控在 85%-95%，
   缺考、作弊、复训、证书过期都存在，成本按讲师课酬/场地/物料/差旅分摊到班次。

日期窗口：2026-01-01 ~ 2026-10-31，工作日一律用 common.is_biz_day 判定。
"""
import hashlib
from datetime import date, datetime, timedelta

import config as C
import common as K
import registry as R


# ==================================================================
# 0. 日历与常量
# ==================================================================
def _all_days(lo, hi):
    out, d = [], lo
    while d <= hi:
        out.append(d)
        d += timedelta(days=1)
    return out


BIZ_DAYS = [d for d in K.workdays(C.FY_START, C.REF_DATE) if K.is_biz_day(d)]
ALL_DAYS = _all_days(C.FY_START, C.REF_DATE)
WEEKEND_DAYS = [d for d in ALL_DAYS if d.weekday() >= 5]
HOLIDAY_WEEKDAYS = [d for d in ALL_DAYS if d.weekday() < 5 and K.is_holiday(d)]

# 办公点：城市、围栏中心（贴近真实园区）、园区名
LOC_INFO = {
    "WL-BJ-01": ("北京", 39.995540, 116.480510, "望京"),
    "WL-BJ-02": ("北京", 39.982610, 116.310530, "中关村"),
    "WL-SH-01": ("上海", 31.203460, 121.601180, "张江"),
    "WL-SH-02": ("上海", 31.185240, 121.456180, "徐汇"),
    "WL-SZ-01": ("深圳", 22.531030, 113.943510, "深圳湾"),
    "WL-HZ-01": ("杭州", 30.280960, 120.023050, "未来科技城"),
    "WL-CD-01": ("成都", 30.572760, 104.066810, "天府软件园"),
    "WL-HK-01": ("香港", 22.311880, 114.221040, "观塘"),
}

# 职能 → 工作日加班概率（tech 15%、review 25%、sales 20%、hr/fin 5% 为给定口径）
OT_DAY_RATE = {
    "tech": 0.15, "review": 0.25, "sales": 0.20, "hr": 0.05, "fin": 0.05,
    "algo": 0.14, "data": 0.12, "qa": 0.10, "sre": 0.22, "sec": 0.10,
    "product": 0.10, "design": 0.07, "content": 0.08, "growth": 0.09,
    "research": 0.05, "cs": 0.14, "delivery": 0.16, "presales": 0.12,
    "mkt": 0.10, "channel": 0.10, "bizops": 0.07, "intl": 0.11,
    "legal": 0.05, "admin": 0.04, "pmo": 0.13, "strategy": 0.06,
    "corp": 0.04, "bg": 0.04,
}

OT_REASONS = {
    "tech": ["版本发布值守，配合灰度放量与回滚预案",
             "线上连接池耗尽故障抢修，扩容后观察半小时水位",
             "重构批次联调，等下游接口就绪后跑通全链路",
             "季度容量评估，压测环境跑完整链路并出报告"],
    "review": ["审核队列积压清理，保障 24 小时时效承诺",
               "专项内容巡检，处理批量误判申诉",
               "新人审核质检复核，追赶当日抽检量"],
    "sales": ["客户现场方案演示，配合客户内部决策会",
              "月末签单收口，整理合同与回款材料",
              "大客户招标答疑，准备技术应答文件"],
    "algo": ["模型训练任务跨夜运行，盯指标收敛",
             "线上效果回滚验证，对比 A/B 两组离线指标"],
    "data": ["数仓日批延迟补数，核对上游表结构变更",
             "月度指标口径对齐，重跑看板数据"],
    "sre": ["机房网络抖动处置，切换备用链路并复盘",
            "大促容量扩容，完成节点预热与压测"],
    "cs": ["客户上线支持，驻场到业务验证完成",
           "工单峰值处理，跟进 P1 故障闭环"],
    "delivery": ["客户现场实施割接，可用窗口只有一晚",
                 "上线验收文档补充与客户培训交付"],
    "fin": ["月末结账数据核对与凭证补录", "审计底稿整理，配合外部审阅"],
    "hr": ["季度绩效校准会材料准备", "年度调薪测算与预算复核"],
}
OT_REASON_DEFAULT = ["项目节点冲刺，补齐交付材料",
                     "跨时区会议，配合海外团队时间",
                     "临时任务插入，需在次日晨会前完成"]

# 请假分布：年假 45%、事假 20%、病假 18%、调休 10%、婚丧产假 7%
LEAVE_BUCKETS = [("年假", 45), ("事假", 20), ("病假", 18), ("调休", 10), ("婚丧产假", 7)]

LEAVE_REASONS = {
    "LV_01": ["年假出行，机票已出票", "陪家人休假，工作已交接", "调休连年假，回老家"],
    "LV_02": ["办理房产过户手续", "孩子学校家长会", "家中水管改造需要到场", "陪同家人就医"],
    "LV_03": ["急性肠胃炎，医院开具病假条", "腰椎间盘突出复查", "流感发热，居家休息",
              "智齿拔除术后恢复"],
    "LV_04": ["上月大促加班调休", "版本发布值守后调休", "周末值班换取调休"],
    "LV_05": ["本人结婚，已提交结婚证", "婚礼及往返路程"],
    "LV_06": ["直系亲属去世，回乡处理后事"],
    "LV_07": ["生产，已提交出生医学证明", "产假开始，工作已交接"],
    "LV_08": ["配偶生产，陪产假"],
    "LV_09": ["子女未满三周岁，育儿假"],
    "LV_10": ["工伤康复期"],
    "LV_11": ["个人事务，申请无薪假"],
    "LV_12": ["产检，半天"],
    "LV_13": ["职业资格考试"],
    "LV_14": ["探亲假，异地父母"],
}

TRIP_REASONS = {
    "国内出差": ["客户现场需求调研与方案汇报", "区域季度复盘会", "供应商年度评审",
                 "行业峰会参展与客户接待", "交付项目阶段验收"],
    "海外出差": ["东南亚市场渠道拓展拜访", "中东客户 POC 现场支持",
                 "海外合作伙伴年度会议"],
    "市内公出": ["客户总部方案讲解", "参加行业沙龙", "政务大厅递交备案材料",
                 "招聘会现场面试"],
    "客户驻场": ["客户系统割接驻场支持", "大客户上线陪跑", "季度业务复盘驻场"],
    "居家办公": ["居家处理文档与需求评审", "家中有事，居家办公", "远程支持线上问题"],
    "外派常驻": ["外派区域交付中心常驻"],
}

CITIES = ["北京", "上海", "深圳", "杭州", "成都", "广州", "南京", "武汉",
          "西安", "苏州", "长沙", "青岛", "厦门", "合肥", "天津"]
OVERSEAS_CITIES = ["新加坡", "吉隆坡", "迪拜", "雅加达", "曼谷", "东京", "香港"]

APPRAISE_LEVELS = ["L1", "L2", "L3", "L4", "L5"]


# ==================================================================
# 1. 小工具
# ==================================================================
def _md5(*parts):
    return hashlib.md5("|".join(str(p) for p in parts).encode("utf-8")).hexdigest()


def _hid(prefix, *parts):
    """哈希主键：业务键的确定性哈希，重算幂等。

    用十进制定宽而不是十六进制，是为了让主键形态统一（18 位定宽数字），
    自动校验里的 A3 形态检查才不会因为 hex 字母随机而误报几十种形态。
    """
    return "%s%018d" % (prefix, int(_md5(*parts), 16) % (10 ** 18))


def _ts(base_day, minutes):
    """基准日 + 当日分钟数 → 'YYYY-MM-DD HH:MM:SS'（minutes 可跨天）。"""
    dt = datetime(base_day.year, base_day.month, base_day.day) + timedelta(minutes=int(minutes))
    return dt.strftime("%Y-%m-%d %H:%M:%S")


def _ym(d):
    return "%04d-%02d" % (d.year, d.month)


def _ymd(d):
    return d.strftime("%Y%m%d")


def _month_end(y, m):
    return K.month_end(y, m)


def _fence_of(loc_code):
    p = (loc_code or "").split("-")
    return "GF-%s%s" % (p[1], p[2]) if len(p) >= 3 else ""


def _func(e):
    return e["_org"]["func_tag"]


def _cc(e):
    return e["_org"].get("cost_center_code", "") or ""


def _entity(e):
    return e["_org"].get("legal_entity_code", "") or e.get("legal_entity_code", "")


def _approver(e):
    return e.get("direct_manager_id") or e.get("hrbp_emp_id") or ""


def _seniority_years(e):
    return round((C.REF_DATE - e["hire_date"]).days / 365.25, 2)


# ==================================================================
# 2. POP01 班次 / POP02 考勤组
# ==================================================================
def build_shifts():
    """班次定义：固定班、弹性班、轮班三班、夜班、综合工时、不定时、驻场、实习。"""
    specs = [
        # code, name, type, start, end, break, late, early, flex_start, flex_end,
        # min_ot, calc_method, group, remark
        ("SHIFT_9TO6", "标准 09:00-18:00", "固定班", "09:00", "18:00", 60, 10, 10, 0, 0,
         30, "取两者较严", "", "职能与成都研发标准班，午休 1 小时"),
        ("SHIFT_830TO530", "标准 08:30-17:30", "固定班", "08:30", "17:30", 60, 10, 10, 0, 0,
         30, "取两者较严", "", "深圳与成都职能错峰半小时，避开早高峰"),
        ("SHIFT_9TO6_FLEX", "弹性 09:30-18:30", "弹性班", "09:30", "18:30", 60, 5, 10, 60, 60,
         30, "取两者较严", "", "研发弹性班，09:30-10:30 之间到岗均可，满 8 小时"),
        ("SHIFT_10TO7_FLEX", "弹性 10:00-19:00", "弹性班", "10:00", "19:00", 60, 5, 10, 60, 60,
         30, "取两者较严", "", "上海职场通勤长，弹班上浮一小时"),
        ("SHIFT_ROT_DAY", "轮班白班 08:00-20:00", "轮班", "08:00", "20:00", 120, 10, 10, 0, 0,
         60, "取两者较严", "AG_000104", "审核与技术支持白班，含两段用餐，日工时 10 小时"),
        ("SHIFT_ROT_MID", "轮班中班 14:00-23:00", "轮班", "14:00", "23:00", 60, 10, 10, 0, 0,
         30, "取两者较严", "AG_000104", "中班补贴 40 元/班"),
        ("SHIFT_ROT_NIGHT", "夜班 22:00-06:00", "夜班", "22:00", "06:00", 30, 15, 15, 0, 0,
         30, "取两者较严", "AG_000105", "跨天班，考勤日归属上班当日，夜班补贴 80 元/班"),
        ("SHIFT_SALES_FLEX", "销售外勤 09:00-18:00", "弹性班", "09:00", "18:00", 60, 5, 5, 90, 90,
         30, "按审批单", "AG_000113", "外勤以客户拜访单为出勤依据，允许晚到"),
        ("SHIFT_EXEC", "管理岗 09:30-18:30", "不定时班", "09:30", "18:30", 60, 30, 30, 120, 120,
         60, "按审批单", "AG_000101", "总监及以上不定时工作制，按月看结果不看打卡"),
        ("SHIFT_SITE", "驻场 09:00-18:00", "固定班", "09:00", "18:00", 60, 15, 15, 0, 0,
         30, "取两者较严", "AG_000102", "客户现场驻场，作息随客户"),
        ("SHIFT_INTERN", "实习 09:30-18:30", "固定班", "09:30", "18:30", 60, 15, 15, 0, 0,
         60, "按打卡时间", "AG_000103", "实习生按实际到岗时长计薪"),
        ("SHIFT_COMP_9TO6", "综合工时白班 09:00-18:00", "综合工时班", "09:00", "18:00",
         60, 10, 10, 0, 0, 30, "取两者较严", "AG_000106",
         "综合计算工时制，季度总工时 500 小时，超出部分 1.5 倍"),
        ("SHIFT_STANDBY", "值班 00:00-24:00", "跨天班", "09:00", "09:00", 0, 0, 0, 0, 0,
         60, "按审批单", "AG_000107", "24 小时值班，按值班单计，不打卡"),
    ]
    rows = []
    for (code, name, stype, s, en, brk, late, early, fs, fe, mot, method, gid, remark) in specs:
        start_min = int(s[:2]) * 60 + int(s[3:])
        end_min = int(en[:2]) * 60 + int(en[3:])
        cross = 1 if end_min <= start_min and code != "SHIFT_STANDBY" else 0
        if code == "SHIFT_STANDBY":
            cross = 1
        if cross:
            end_min += 24 * 60
        std = round((end_min - start_min - brk) / 60.0, 2)
        rows.append({
            "shift_code": code,
            "shift_name": name,
            "shift_type": stype,
            "work_start_time": s,
            "work_end_time": en,
            "is_cross_day": cross,
            "break_minutes": brk,
            "standard_hours": std,
            "late_threshold_minutes": late,
            "early_leave_threshold_minutes": early,
            "flexible_start_minutes": fs,
            "flexible_end_minutes": fe,
            "min_overtime_unit_minutes": mot,
            "time_calc_method": method,
            "attendance_group_id": gid,
            "version_no": 1,
            "effective_start_date": date(2025, 1, 1),
            "effective_end_date": "",
            "shift_status": "启用",
            "remark": remark,
            # ---- 内部派生 ----
            "_start": start_min, "_end_abs": end_min, "_break": brk,
            "_late": late, "_early": early, "_flex": fs, "_std": std,
            "_cross": cross,
        })
    return rows


GROUP_DEFS = [
    # 顺序即优先级：特殊人群（高管/外包/实习）→ 轮班 → 地域/职能兜底
    dict(gid="AG_000101", name="总监及以上不定时考勤组", sys="不定时工时",
         funcs=None, locs=None, grades=("M3", "M4"), etypes=None, org_kw=None,
         shift="SHIFT_EXEC", hours=8.0, month_std=0.0, punch="APP_GPS|APP_WIFI|网页补录",
         makeup=2, tags=(), org_func="corp",
         remark="不定时工作制，只做结果管理，考勤异常不影响薪资"),
    dict(gid="AG_000102", name="客户现场外包驻场考勤组", sys="外包驻场",
         funcs=None, locs=None, grades=None, etypes=("外包",), org_kw=None,
         shift="SHIFT_SITE", hours=8.0, month_std=0.0, punch="考勤机人脸|工卡闸机",
         makeup=3, tags=("外包驻场",), org_func="delivery",
         remark="外包人员作息随客户，驻场主管代排班，补卡需客户方确认"),
    dict(gid="AG_000103", name="实习生弹性考勤组", sys="实习工时",
         funcs=None, locs=None, grades=None, etypes=("实习", "兼职"), org_kw=None,
         shift="SHIFT_INTERN", hours=8.0, month_std=0.0, punch="APP_GPS|APP_WIFI",
         makeup=4, tags=("实习",), org_func="hr",
         remark="实习生按实际到岗时长计薪，每周不少于 3 天"),
    dict(gid="AG_000104", name="内容审核轮班组-北京", sys="综合计算工时",
         funcs=("review",), locs=("WL-BJ-01", "WL-BJ-02", "WL-SH-01", "WL-SH-02"),
         grades=None, etypes=None, org_kw=None, shift="SHIFT_ROT_DAY", hours=10.0,
         month_std=174.0, punch="考勤机人脸|工卡闸机", makeup=2, tags=("轮班",),
         org_func="review", remark="白班中班夜班三班轮转，按季度综合工时核算"),
    dict(gid="AG_000105", name="内容审核夜班组-成都", sys="综合计算工时",
         funcs=("review",), locs=("WL-CD-01", "WL-HZ-01"), grades=None, etypes=None,
         org_kw=None, shift="SHIFT_ROT_NIGHT", hours=8.0, month_std=174.0,
         punch="考勤机人脸|工卡闸机", makeup=2, tags=("轮班",), org_func="review",
         remark="以夜班为主，跨天考勤日归上班当日，夜班补贴 80 元/班"),
    dict(gid="AG_000106", name="技术支持值班考勤组", sys="综合计算工时",
         funcs=("cs",), locs=None, grades=None, etypes=None, org_kw="技术支持",
         shift="SHIFT_COMP_9TO6", hours=8.0, month_std=168.0,
         punch="APP_GPS|考勤机人脸", makeup=3, tags=("值班",), org_func="cs",
         remark="7×24 值班，值班表由值班经理排定，节假日值班按 3 倍计"),
    dict(gid="AG_000107", name="SRE 值班响应考勤组", sys="综合计算工时",
         funcs=("sre",), locs=None, grades=None, etypes=None, org_kw=None,
         shift="SHIFT_ROT_DAY", hours=10.0, month_std=176.0, punch="APP_WIFI|考勤机人脸",
         makeup=2, tags=("值班",), org_func="sre",
         remark="值班响应组按轮值表排班，夜间告警按值班单计酬"),
    dict(gid="AG_000108", name="北京研发弹性考勤组", sys="弹性工时",
         funcs=("tech", "data", "algo", "qa", "sec"), locs=("WL-BJ-01", "WL-BJ-02"),
         grades=None, etypes=None, org_kw=None, shift="SHIFT_9TO6_FLEX", hours=8.0,
         month_std=0.0, punch="APP_GPS|APP_WIFI|考勤机人脸", makeup=5, tags=("研发",),
         org_func="tech", remark="09:30-10:30 弹性到岗，每日满 8 小时"),
    dict(gid="AG_000109", name="上海研发弹性考勤组", sys="弹性工时",
         funcs=("tech", "data", "algo", "qa", "sec"), locs=("WL-SH-01", "WL-SH-02"),
         grades=None, etypes=None, org_kw=None, shift="SHIFT_10TO7_FLEX", hours=8.0,
         month_std=0.0, punch="APP_GPS|APP_WIFI|考勤机人脸", makeup=5, tags=("研发",),
         org_func="tech", remark="弹班上浮至 10:00，配合上海通勤半径"),
    dict(gid="AG_000110", name="深圳研发标准考勤组", sys="标准工时",
         funcs=("tech", "data", "algo", "qa", "sec"), locs=("WL-SZ-01",),
         grades=None, etypes=None, org_kw=None, shift="SHIFT_830TO530", hours=8.0,
         month_std=0.0, punch="考勤机人脸|工卡闸机", makeup=3, tags=("研发",),
         org_func="tech", remark="深圳职场按标准工时，08:30 到岗"),
    dict(gid="AG_000111", name="成都研发标准考勤组", sys="标准工时",
         funcs=None, locs=("WL-CD-01", "WL-HZ-01"), grades=None, etypes=None,
         org_kw=None, shift="SHIFT_9TO6", hours=8.0, month_std=0.0,
         punch="考勤机人脸", makeup=3, tags=("研发",), org_func="tech",
         remark="成都/杭州职场统一标准工时，午休 12:00-13:00"),
    dict(gid="AG_000112", name="香港主体标准考勤组", sys="标准工时",
         funcs=None, locs=("WL-HK-01",), grades=None, etypes=None, org_kw=None,
         shift="SHIFT_9TO6", hours=8.0, month_std=0.0, punch="工卡闸机|APP_WIFI",
         makeup=2, tags=("境外",), org_func="intl",
         remark="香港公众假期与内地不一致，按主体所在地日历执行"),
    dict(gid="AG_000113", name="销售外勤考勤组", sys="不定时工时",
         funcs=("sales", "channel", "presales"), locs=None, grades=None, etypes=None,
         org_kw=None, shift="SHIFT_SALES_FLEX", hours=8.0, month_std=0.0,
         punch="APP_GPS|APP_WIFI", makeup=6, tags=("外勤",), org_func="sales",
         remark="外勤打卡需关联客户地址，每月允许 6 次补卡"),
    dict(gid="AG_000114", name="市场与增长弹性考勤组", sys="弹性工时",
         funcs=("mkt", "growth", "content", "intl", "research", "strategy", "bizops"),
         locs=None, grades=None, etypes=None, org_kw=None, shift="SHIFT_9TO6_FLEX",
         hours=8.0, month_std=0.0, punch="APP_GPS|APP_WIFI|考勤机人脸", makeup=4,
         tags=("市场",), org_func="mkt", remark="活动期弹性到岗，活动结束可申请调休"),
    dict(gid="AG_000115", name="客户成功标准考勤组", sys="标准工时",
         funcs=("cs",), locs=None, grades=None, etypes=None, org_kw=None,
         shift="SHIFT_9TO6", hours=8.0, month_std=0.0, punch="APP_WIFI|考勤机人脸",
         makeup=3, tags=("客户成功",), org_func="cs",
         remark="以客户上班时间为准，多数从 09:00 开始"),
    dict(gid="AG_000116", name="交付实施标准考勤组", sys="标准工时",
         funcs=("delivery", "pmo"), locs=None, grades=None, etypes=None, org_kw=None,
         shift="SHIFT_9TO6", hours=8.0, month_std=0.0, punch="APP_GPS|考勤机人脸",
         makeup=4, tags=("交付",), org_func="delivery",
         remark="驻客户现场时按客户作息打卡，需上传现场照片"),
    dict(gid="AG_000117", name="职能标准考勤组", sys="标准工时",
         funcs=("hr", "fin", "legal", "admin", "corp", "bg", "product", "design"),
         locs=None, grades=None, etypes=None, org_kw=None, shift="SHIFT_9TO6",
         hours=8.0, month_std=0.0, punch="考勤机人脸|工卡闸机", makeup=3, tags=("职能",),
         org_func="hr", remark="职能中心标准工时，法定节假日按国家安排放假"),
    dict(gid="AG_000118", name="成都职能错峰考勤组", sys="标准工时",
         funcs=("hr", "fin", "admin"), locs=("WL-CD-01",), grades=None, etypes=None,
         org_kw=None, shift="SHIFT_830TO530", hours=8.0, month_std=0.0,
         punch="考勤机人脸", makeup=3, tags=("职能",), org_func="hr",
         remark="成都职能错峰半小时，17:30 下班"),
    dict(gid="AG_000119", name="默认标准考勤组", sys="标准工时",
         funcs=None, locs=None, grades=None, etypes=None, org_kw=None,
         shift="SHIFT_9TO6", hours=8.0, month_std=0.0, punch="考勤机人脸|APP_GPS",
         makeup=2, tags=(), org_func="corp",
         remark="未匹配到任何规则的新员工归入本组，待 HR 手工调整"),
]

# 轮班组的班次轮转表（按 ISO 周序号取模，保证同一周内班次稳定）
ROTATION = {
    "AG_000104": ["SHIFT_ROT_DAY", "SHIFT_ROT_DAY", "SHIFT_ROT_MID", "SHIFT_ROT_DAY",
                  "SHIFT_ROT_MID", "SHIFT_ROT_NIGHT"],
    "AG_000105": ["SHIFT_ROT_NIGHT", "SHIFT_ROT_NIGHT", "SHIFT_ROT_MID", "SHIFT_ROT_NIGHT"],
    "AG_000106": ["SHIFT_COMP_9TO6", "SHIFT_COMP_9TO6", "SHIFT_ROT_MID",
                  "SHIFT_COMP_9TO6"],
    "AG_000107": ["SHIFT_ROT_DAY", "SHIFT_ROT_NIGHT", "SHIFT_ROT_DAY", "SHIFT_ROT_DAY"],
}


def build_attendance_groups(nodes):
    """考勤组：按工时制度 × 人群 × 地域圈定，绑定到组织单元。"""
    by_func = {}
    for n in nodes:
        by_func.setdefault(n["func_tag"], []).append(n)
    rows = []
    default_org = by_func.get("corp", nodes[:1])[0]
    for g in GROUP_DEFS:
        cands = sorted(by_func.get(g["org_func"], []), key=lambda n: abs(n["org_level"] - 3))
        org = cands[0] if cands else default_org
        include_tags = list(g["tags"]) + list(g["funcs"] or [])
        scope = ('{"include_emp_ids":[],"exclude_emp_ids":[],"include_tags":[%s]}'
                 % ",".join('"%s"' % t for t in include_tags))
        rows.append({
            "attendance_group_id": g["gid"],
            "group_name": g["name"],
            "work_time_system": g["sys"],
            "org_id": org["org_id"],
            "location_code": (g["locs"][0] if g["locs"] else ""),
            "emp_scope_rule": scope,
            "punch_method": g["punch"],
            "gps_fence_id": _fence_of(g["locs"][0]) if g["locs"] else "",
            "fence_radius_meters": 200 if g["locs"] else 0,
            "allow_makeup_punch": 1,
            "makeup_limit_per_month": g["makeup"],
            "makeup_window_days": 3 if g["makeup"] >= 4 else 2,
            "overtime_need_approval": 0 if g["sys"] == "不定时工时" else 1,
            "workday_hours": g["hours"],
            "month_standard_hours": g["month_std"],
            "is_default_group": 1 if g["gid"] == "AG_000119" else 0,
            "version_no": 1,
            "effective_start_date": date(2025, 1, 1),
            "effective_end_date": "",
            "group_status": "启用",
            "_def": g,
        })
    return rows


def pick_group(e, groups):
    """按优先级匹配考勤组：特殊人群 → 轮班 → 地域/职能兜底。

    注意匹配不到时落到默认组，而不是"随机挑一个"——真实系统的兜底逻辑
    就是默认组 + HR 待办，随机匹配会让同一个人的班次在月度之间跳变。
    """
    func = _func(e)
    loc = e.get("work_location_code", "")
    grade = e.get("grade_code", "")
    etype = e.get("employment_type", "")
    org_name = e["_org"].get("org_name", "")
    for row in groups:
        g = row["_def"]
        if g["grades"] and grade not in g["grades"]:
            continue
        if g["etypes"] and etype not in g["etypes"]:
            continue
        if g["funcs"] and func not in g["funcs"]:
            continue
        if g["locs"] and loc not in g["locs"]:
            continue
        if g["org_kw"] and g["org_kw"] not in org_name:
            continue
        return row
    return groups[-1]


# ==================================================================
# 3. POP07 假期类型
# ==================================================================
def build_leave_types():
    """假期类型：法定假 + 公司福利假 + 个人假 + 调休，附额度与证明材料要求。"""
    spec = [
        # code, name, category, statutory, pay, ratio, quota, annual_days, unit,
        # min_unit, validity, carryover, issue, seniority, proof, advance,
        # hourly, gender, remark
        ("LV_01", "年假", "法定假", 1, "全薪", None, 1, 7.0, "天", "0.5天",
         "次年3月31日前有效", 5.0, "按司龄分档",
         "<1年 5 天，1-3年 7 天，3-5年 10 天，5-10年 15 天，>=10年 20 天",
         "无需材料", 3, 1, "不限", "按社保累计工龄核定档位，入职当年按月折算"),
        ("LV_02", "事假", "个人假", 0, "无薪", None, 0, 0.0, "天", "0.5天",
         "长期有效", None, "入职即发全额", None, "无需材料", 2, 1, "不限",
         "事假扣当日工资，月度累计超 5 天进入绩效关注"),
        ("LV_03", "病假", "个人假", 1, "按比例计薪", 70.0, 0, 0.0, "天", "0.5天",
         "长期有效", None, "入职即发全额", None, "病假条", 0, 1, "不限",
         "病假工资按当地最低工资 80% 与本人工资 70% 孰高执行"),
        ("LV_04", "调休", "调休假", 0, "全薪", None, 1, 0.0, "天", "1小时",
         "次年3月31日前有效", 0.0, "按月折算", None, "无需材料", 1, 1, "不限",
         "加班审批选择调休时按 1:1 折算，有效期至次年 3 月 31 日"),
        ("LV_05", "婚假", "法定假", 1, "全薪", None, 0, 10.0, "天", "1天",
         "长期有效", None, "入职即发全额", None, "结婚证", 7, 0, "不限",
         "国家 3 天 + 北京地方奖励 7 天，登记后一年内使用"),
        ("LV_06", "丧假", "法定假", 1, "全薪", None, 0, 3.0, "天", "1天",
         "长期有效", None, "入职即发全额", None, "死亡证明", 1, 0, "不限",
         "直系亲属 3 天，旁系 1 天，异地可加路程假"),
        ("LV_07", "产假", "法定假", 1, "按社保基数计发", None, 0, 158.0, "天", "1天",
         "长期有效", None, "入职即发全额", None, "出生医学证明", 30, 0, "仅女",
         "98 天基本产假 + 60 天奖励假，剖宫产加 15 天"),
        ("LV_08", "陪产假", "法定假", 1, "全薪", None, 0, 15.0, "天", "1天",
         "长期有效", None, "入职即发全额", None, "出生医学证明", 7, 0, "仅男",
         "配偶生育，15 天连续自然日"),
        ("LV_09", "育儿假", "公司福利假", 0, "全薪", None, 1, 5.0, "天", "1天",
         "自然年清零", 0.0, "每年1月1日统一发放", None, "出生医学证明", 3, 0, "不限",
         "子女未满三周岁，每年 5 天，父母双方各自享有"),
        ("LV_10", "工伤假", "法定假", 1, "全薪", None, 0, 0.0, "天", "1天",
         "长期有效", None, "入职即发全额", None, "工伤认定书", 0, 0, "不限",
         "停工留薪期按工伤认定结论执行"),
        ("LV_11", "无薪事假", "无薪假", 0, "无薪", None, 0, 0.0, "天", "0.5天",
         "长期有效", None, "入职即发全额", None, "无需材料", 3, 1, "不限",
         "事假额度用尽后转无薪假，需 HRBP 加签"),
        ("LV_12", "产检假", "法定假", 1, "全薪", None, 0, 0.0, "天", "0.5天",
         "长期有效", None, "入职即发全额", None, "出生医学证明", 0, 1, "仅女",
         "怀孕期间产检按医嘱给假，不计入产假天数"),
        ("LV_13", "考试假", "公司福利假", 0, "全薪", None, 0, 2.0, "天", "0.5天",
         "自然年清零", 0.0, "每年1月1日统一发放", None, "无需材料", 5, 1, "不限",
         "职业资格考试每年 2 天，自助申请，系统不强制校验材料"),
        ("LV_14", "探亲假", "法定假", 1, "全薪", None, 0, 20.0, "天", "1天",
         "长期有效", None, "入职即发全额", None, "无需材料", 15, 0, "不限",
         "工作满一年且父母异地，未婚每年 20 天"),
    ]
    rows = []
    for s in spec:
        (code, name, cat, stat, pay, ratio, quota, days, unit, minu, validity,
         carry, issue, seniority, proof, advance, hourly, gender, remark) = s
        rows.append({
            "leave_type_code": code,
            "leave_type_name": name,
            "leave_category": cat,
            "is_statutory": stat,
            "pay_type": pay,
            "pay_ratio": ratio if ratio is not None else "",
            "is_quota_based": quota,
            "annual_quota_days": days if days else "",
            "quota_unit": unit,
            "min_leave_unit": minu,
            "quota_validity_rule": validity,
            "carryover_limit_days": carry if carry is not None else "",
            "quota_issue_rule": issue,
            "seniority_tier_rule": seniority or "",
            "proof_requirement": proof,
            "advance_notice_days": advance,
            "allow_hourly": hourly,
            "gender_limit": gender,
            "entity_scope": "[]",
            "version_no": 1,
            "effective_start_date": date(2025, 1, 1),
            "effective_end_date": "",
            "leave_type_status": "启用",
            "_remark": remark,
        })
    return rows


# ==================================================================
# 4. 考勤人群抽样
# ==================================================================
def pick_attendance_population(employees, rng, ratio=0.26, must_include=None):
    """按职能分层抽样 + 办公地保底 + 工时填报人强制纳入。

    全量 3000 人 × 197 工作日 = 59 万行日汇总，导出会撑爆内存，
    所以按职能抽到约 1/4（每个职能至少 6 人），再给每个办公地补到 10 人。

    但抽样人群必须覆盖「填过项目工时的人」：项目域先跑，工时明细里出现
    1375 个人，而考勤只抽到 783 个，等于 1022 个人在工作日填了工时却查不到
    考勤记录——按「工时 vs 出勤」做加班率或人效分析时直接断链。
    """
    active = [e for e in employees if e["emp_status"] in ("在职", "试用")]
    forced = set(must_include or ())
    by_func = {}
    for e in active:
        by_func.setdefault(_func(e), []).append(e)

    chosen = {}
    for e in active:                      # 强制纳入的不参与抽样，先占位
        if e["emp_id"] in forced:
            chosen[e["emp_id"]] = e
    for f in sorted(by_func):
        pool = sorted(by_func[f], key=lambda x: x["emp_id"])
        n = max(6, int(round(len(pool) * ratio)))
        for e in rng.sample(pool, min(n, len(pool))):
            chosen[e["emp_id"]] = e

    by_loc = {}
    for e in active:
        by_loc.setdefault(e.get("work_location_code", ""), []).append(e)
    for loc in sorted(by_loc):
        pool = by_loc[loc]
        cur = len([1 for e in chosen.values() if e.get("work_location_code") == loc])
        need = 10 - cur
        if need <= 0:
            continue
        rest = [e for e in pool if e["emp_id"] not in chosen]
        if not rest:
            continue
        for e in rng.sample(rest, min(need, len(rest))):
            chosen[e["emp_id"]] = e
    return sorted(chosen.values(), key=lambda x: x["emp_id"])


def pick_punch_cohort(pop, rng, ratio=0.26):
    """打卡流水样本群：在日汇总人群里再抽一层。"""
    n = max(20, int(round(len(pop) * ratio)))
    picked = rng.sample(pop, min(n, len(pop)))
    return {e["emp_id"] for e in picked}


# ==================================================================
# 5. POP08 请假单 + POP09 额度快照
# ==================================================================
def _leave_type_for_bucket(bucket, gender, rng):
    if bucket == "年假":
        return "LV_01"
    if bucket == "事假":
        return "LV_02"
    if bucket == "病假":
        return "LV_03"
    if bucket == "调休":
        return "LV_04"
    pairs = [("LV_05", 0.34), ("LV_06", 0.22)]
    if gender == "女":
        pairs += [("LV_07", 0.26), ("LV_12", 0.08)]
    else:
        pairs += [("LV_08", 0.30)]
    pairs += [("LV_09", 0.08)]
    return K.pick(rng, pairs)


def _leave_duration(code, rng):
    """不同假别的天数分布——不是统一 1 天。"""
    table = {
        "LV_01": [(1, 0.42), (2, 0.24), (3, 0.16), (4, 0.10), (5, 0.06), (7, 0.02)],
        "LV_02": [(0.5, 0.18), (1, 0.50), (2, 0.22), (3, 0.10)],
        "LV_03": [(0.5, 0.10), (1, 0.40), (2, 0.30), (3, 0.14), (5, 0.06)],
        "LV_04": [(0.5, 0.22), (1, 0.58), (2, 0.20)],
        "LV_05": [(3, 0.45), (5, 0.25), (10, 0.30)],
        "LV_06": [(1, 0.28), (3, 0.62), (4, 0.10)],
        "LV_07": [(158, 0.86), (173, 0.14)],
        "LV_08": [(15, 1.0)],
        "LV_09": [(0.5, 0.25), (1, 0.55), (2, 0.20)],
        "LV_12": [(0.5, 1.0)],
        "LV_13": [(0.5, 0.40), (1, 0.45), (2, 0.15)],
        "LV_14": [(10, 0.40), (15, 0.35), (20, 0.25)],
        "LV_10": [(30, 0.5), (60, 0.5)],
        "LV_11": [(1, 0.6), (2, 0.4)],
    }
    return K.pick(rng, table.get(code, [(1, 1.0)]))


# 按自然日计天数的假别（含休息日），其余按工作日数
NATURAL_LEAVE = {"LV_05", "LV_06", "LV_07", "LV_08", "LV_10", "LV_14"}


def build_leave_requests(pop, rng):
    """请假单：先落单据，再由单据反推每日请假状态，保证与日汇总一致。

    年假/事假/病假按工作日计天；婚丧产假按自然日计天（期间休息日不另扣假）。
    """
    rows, day_map, month_agg = [], {}, {}
    used = {}
    seq = {}
    for e in pop:
        eid = e["emp_id"]
        hire = e["hire_date"]
        lim_lo = max(hire, C.FY_START)
        if lim_lo > C.REF_DATE:
            continue
        used[eid] = set()
        n_req = K.pick(rng, [(1, 0.10), (2, 0.21), (3, 0.28), (4, 0.23),
                             (5, 0.12), (6, 0.06)])
        if e["emp_status"] == "试用":
            n_req = max(1, n_req - 1)

        for _ in range(n_req):
            bucket = K.pick(rng, LEAVE_BUCKETS)
            code = _leave_type_for_bucket(bucket, e.get("gender", "男"), rng)
            days = _leave_duration(code, rng)
            if code == "LV_07":
                days = float(days)

            first = None
            for _try in range(30):
                if code in NATURAL_LEAVE:
                    need_cal = int(days)
                    lo = lim_lo
                    hi = C.REF_DATE - timedelta(days=need_cal + 2)
                    if hi <= lo:
                        # 窗口装不下长假（比如 9 月入职请产假），降级为病假
                        code, days = "LV_03", 2.0
                        continue
                    cand = K.rand_date(rng, lo, hi)
                    span = _all_days(cand, cand + timedelta(days=need_cal - 1))
                    work_days = [d for d in span if K.is_biz_day(d)]
                else:
                    lo = lim_lo
                    hi = C.REF_DATE - timedelta(days=1)
                    if hi <= lo:
                        break
                    cand = K.rand_date(rng, lo, hi)
                    step = 0
                    while not K.is_biz_day(cand):
                        cand += timedelta(days=1)
                        step += 1
                        if step > 10:
                            break
                    if not K.is_biz_day(cand) or cand > C.REF_DATE - timedelta(days=1):
                        continue
                    work_days, cur, remain = [cand], cand, float(days)
                    while remain > 1.0:
                        cur += timedelta(days=1)
                        if cur > C.REF_DATE:
                            break
                        if K.is_biz_day(cur):
                            work_days.append(cur)
                            remain -= 1
                    span = _all_days(cand, work_days[-1])
                if not work_days:
                    continue
                if any(d in used[eid] for d in work_days):
                    continue
                # 只把工作日标进 day_map，休息日不占考勤
                for d in work_days:
                    used[eid].add(d)
                first = cand
                break
            if first is None:
                continue

            last = work_days[-1]
            half = (days % 1) == 0.5
            leave_hours = round(len(work_days) * 8.0 - (4.0 if half else 0.0), 2)
            cross = 1 if len(span) > len(work_days) or any(
                not K.is_biz_day(d) for d in span) else 0
            ym = _ym(first)
            seq[ym] = seq.get(ym, 0) + 1
            use_days = days if code in NATURAL_LEAVE else leave_hours / 8.0

            approve = K.pick(rng, [("已通过", 0.87), ("已销假", 0.03), ("审批中", 0.04),
                                   ("已驳回", 0.03), ("已撤销", 0.02), ("草稿", 0.01)])
            cancelled = K.pick(rng, [("未销假", 0.82), ("已销假", 0.14),
                                     ("部分销假", 0.04)])
            if approve in ("已通过", "已销假"):
                for i, d in enumerate(work_days):
                    h = 8.0
                    if half and i == len(work_days) - 1:
                        h = 4.0
                    day_map[(eid, d)] = (code, h)
                    k = (eid, code, _ym(d))
                    month_agg[k] = round(month_agg.get(k, 0.0) + h / 8.0, 2)

            actual_ret, actual_hours = "", ""
            if approve == "已销假" or cancelled in ("已销假", "部分销假"):
                ret_day = work_days[0] if len(work_days) == 1 else work_days[1]
                actual_ret = _ts(ret_day, 9 * 60 + rng.randint(-15, 45))
                actual_hours = round(max(4.0, leave_hours - 8.0), 2)
            proof = ""
            if code in ("LV_03", "LV_05", "LV_06", "LV_07", "LV_08", "LV_10", "LV_12", "LV_13"):
                proof = ("https://oss.yunqi-tech.com/hr/proof/%s/%s-%s.pdf"
                         % (_ymd(first)[:6], eid, code))

            rows.append({
                "leave_request_id": "LR_%s_%06d" % (ym.replace("-", ""), seq[ym]),
                "emp_id": eid,
                "org_id": e["org_id"],
                "leave_type_code": code,
                "start_time": _ts(first, 9 * 60 + rng.randint(-10, 25)),
                "end_time": _ts(last, 18 * 60 + rng.randint(0, 40)),
                "leave_hours": leave_hours,
                "leave_days": round(use_days, 2),
                "is_cross_holiday": cross,
                "leave_reason": rng.choice(LEAVE_REASONS.get(code, ["个人事务"])),
                "proof_attachment_url": proof,
                "cancel_status": cancelled,
                "actual_return_time": actual_ret,
                "actual_leave_hours": actual_hours,
                "approve_status": approve,
                "current_approver_id": "" if approve in (
                    "已通过", "已驳回", "已撤销", "已销假") else _approver(e),
                "approve_time": _ts(max(first - timedelta(days=1), hire),
                                    15 * 60 + rng.randint(0, 300))
                if approve in ("已通过", "已销假", "已驳回") else "",
                "quota_period": str(first.year),
                "is_paid": 0 if code in ("LV_02", "LV_11") else 1,
                "affects_full_attendance": 0 if code in ("LV_01", "LV_04", "LV_07", "LV_08")
                else 1,
                "emergency_contact_phone": (
                    "1%s%08d" % (rng.choice(["35", "38", "39", "58", "86", "88"]),
                                 rng.randint(10000000, 99999999))
                    if code in ("LV_03", "LV_07", "LV_10") else ""),
                "_code": code, "_first": first, "_days": use_days,
            })
    return rows, day_map, month_agg


def build_leave_quota(pop, leave_month_agg, ot_grant_by_emp, rng):
    """额度快照：年假按月滚动消耗，调休只给当年真的加过班的人出快照。"""
    rows = []
    for e in pop:
        eid = e["emp_id"]
        hire = e["hire_date"]
        sen = _seniority_years(e)
        if sen < 1:
            annual = round(5.0 * min(1.0, max(0.2, (C.REF_DATE - max(hire, C.FY_START)).days / 365.25)), 2)
            proration = round(min(1.0, max(0.0, (C.REF_DATE - max(hire, C.FY_START)).days / 365.25)), 4)
        elif sen < 3:
            annual, proration = 7.0, 1.0
        elif sen < 5:
            annual, proration = 10.0, 1.0
        elif sen < 10:
            annual, proration = 15.0, 1.0
        else:
            annual, proration = 20.0, 1.0

        used_cum = 0.0
        for m in C.MONTHS:
            me = _month_end(C.FY_YEAR, m)
            if me < hire:
                continue
            used_cum = round(used_cum + leave_month_agg.get((eid, "LV_01", "%04d-%02d" % (C.FY_YEAR, m)), 0.0), 2)
            if used_cum > annual:
                used_cum = annual          # 额度用尽后转事假，不会超支
            expired = 0.0
            balance = round(annual - used_cum - expired, 2)
            rows.append({
                "leave_quota_id": _hid("LQ", eid, "LV_01", C.FY_YEAR, me),
                "emp_id": eid,
                "leave_type_code": "LV_01",
                "quota_period": str(C.FY_YEAR),
                "snapshot_date": me,
                "opening_quota_days": annual,
                "granted_days": annual if m == 1 else 0.0,
                "used_days": used_cum,
                "expired_days": expired,
                "carryover_days": 0.0,
                "balance_days": max(0.0, balance),
                "pending_days": 0.0,
                "seniority_years": sen,
                "proration_ratio": proration,
                "quota_status": "正常" if balance > 0 else "已清零",
            })

        grants = ot_grant_by_emp.get(eid, {})
        uses = sum(v for (emp, t, per), v in leave_month_agg.items()
                   if emp == eid and t == "LV_04")
        if not grants and uses <= 0:
            continue
        bal, used_run = 0.0, 0.0
        for m in C.MONTHS:
            me = _month_end(C.FY_YEAR, m)
            if me < hire:
                continue
            per = "%04d-%02d" % (C.FY_YEAR, m)
            g = round(grants.get(per, 0.0), 2)
            u = leave_month_agg.get((eid, "LV_04", per), 0.0)
            bal = round(bal + g - u, 2)
            used_run = round(used_run + u, 2)
            if g == 0 and u == 0 and bal == 0:
                continue
            rows.append({
                "leave_quota_id": _hid("LQ", eid, "LV_04", C.FY_YEAR, me),
                "emp_id": eid,
                "leave_type_code": "LV_04",
                "quota_period": str(C.FY_YEAR),
                "snapshot_date": me,
                "opening_quota_days": 0.0,
                "granted_days": g,
                "used_days": used_run,
                "expired_days": 0.0,
                "carryover_days": 0.0,
                "balance_days": max(0.0, bal),
                "pending_days": 0.0,
                "seniority_years": sen,
                "proration_ratio": 1.0,
                "quota_status": "正常" if bal > 0 else "已清零",
            })
    return rows


# ==================================================================
# 6. POP10 出差与外勤
# ==================================================================
def _trip_profile(e):
    """谁经常出差：销售/售前/客户成功/交付/国际化；研发以居家办公为主。"""
    return {
        "sales": ("国内出差", 0.42), "presales": ("国内出差", 0.36),
        "cs": ("客户驻场", 0.26), "delivery": ("客户驻场", 0.40),
        "intl": ("海外出差", 0.22), "channel": ("国内出差", 0.20),
        "mkt": ("国内出差", 0.16), "bizops": ("市内公出", 0.12),
        "tech": ("居家办公", 0.10), "data": ("居家办公", 0.09),
        "algo": ("居家办公", 0.09), "product": ("居家办公", 0.08),
        "design": ("居家办公", 0.08), "qa": ("居家办公", 0.06),
        "hr": ("市内公出", 0.06), "fin": ("市内公出", 0.05),
        "legal": ("市内公出", 0.05), "content": ("居家办公", 0.04),
        "review": ("居家办公", 0.02), "sre": ("居家办公", 0.03),
        "sec": ("居家办公", 0.04), "research": ("市内公出", 0.10),
        "growth": ("国内出差", 0.12), "pmo": ("国内出差", 0.14),
    }.get(_func(e), ("市内公出", 0.05))


def _allowance(e, ttype):
    if ttype == "海外出差":
        return {"P7": 800, "P8": 1100, "P9": 1400, "M2": 900,
                "M3": 1200, "M4": 1500}.get(e["grade_code"], 700)
    if ttype == "居家办公":
        return 0
    return {"P3": 150, "P4": 200, "P5": 260, "P6": 320, "P7": 380,
            "P8": 450, "P9": 600, "M1": 350, "M2": 420,
            "M3": 520, "M4": 650}.get(e["grade_code"], 200)


def build_trips(pop, rng):
    """出差/外勤/居家办公申请：研发以居家为主，销售与交付以外埠为主。"""
    rows, day_map = [], {}
    seq = {}
    for e in pop:
        eid = e["emp_id"]
        hire = e["hire_date"]
        if hire > C.REF_DATE:
            continue
        ttype, rate = _trip_profile(e)
        n = 0
        for _m in C.MONTHS:
            if rng.random() <= rate:
                n += K.pick(rng, [(1, 0.68), (2, 0.24), (3, 0.08)])
        for _ in range(n):
            lo = max(hire, C.FY_START)
            if lo >= C.REF_DATE - timedelta(days=2):
                break
            cand = K.rand_date(rng, lo, C.REF_DATE - timedelta(days=1))
            step = 0
            while not K.is_biz_day(cand) and cand < C.REF_DATE - timedelta(days=1):
                cand += timedelta(days=1)
                step += 1
                if step > 10:
                    break
            if ttype == "居家办公":
                span_n = 1
            elif ttype in ("客户驻场", "外派常驻"):
                span_n = K.pick(rng, [(3, 0.28), (5, 0.30), (8, 0.24), (12, 0.18)])
            elif ttype == "海外出差":
                span_n = K.pick(rng, [(3, 0.30), (5, 0.36), (7, 0.22), (10, 0.12)])
            else:
                span_n = K.pick(rng, [(1, 0.30), (2, 0.38), (3, 0.22), (4, 0.10)])

            days = [cand]
            cur = cand
            while len(days) < span_n:
                cur += timedelta(days=1)
                if cur > C.REF_DATE:
                    break
                if K.is_biz_day(cur) or ttype in ("客户驻场", "外派常驻"):
                    days.append(cur)
            if not days:
                continue
            first, last = days[0], days[-1]
            approve = K.pick(rng, [("已通过", 0.86), ("已完成", 0.09),
                                   ("审批中", 0.03), ("已驳回", 0.015),
                                   ("已撤销", 0.005)])
            if approve in ("已通过", "已完成"):
                for i, d in enumerate(days):
                    if not K.is_biz_day(d):
                        continue
                    h = 8.0
                    if ttype == "市内公出" and i == 0 and rng.random() < 0.40:
                        h = 4.0
                    day_map[(eid, d)] = (ttype, h)

            ym = _ym(first)
            seq[ym] = seq.get(ym, 0) + 1
            home = LOC_INFO.get(e.get("work_location_code", ""), ("北京", 0, 0, ""))[0]
            if ttype == "海外出差":
                to_city = rng.choice(OVERSEAS_CITIES)
                cross = 1
                currency = "HKD" if to_city == "香港" else (
                    "SGD" if to_city in ("新加坡", "吉隆坡") else "USD")
                fa_no = "外事备 %d-%04d" % (first.year, rng.randint(1000, 9999))
            else:
                to_city = home if ttype != "国内出差" else rng.choice(
                    [c for c in CITIES if c != home])
                cross = 0
                currency = "CNY"
                fa_no = ""
            rows.append({
                "trip_id": "TR_%s_%06d" % (ym.replace("-", ""), seq[ym]),
                "emp_id": eid,
                "org_id": e["org_id"],
                "trip_type": ttype,
                "depart_time": _ts(first, 8 * 60 + rng.randint(-40, 55)),
                "return_time": _ts(last, 19 * 60 + rng.randint(0, 190)),
                "from_city": home,
                "to_city": to_city,
                "is_cross_border": cross,
                "trip_reason": rng.choice(TRIP_REASONS.get(ttype, ["客户现场支持"])),
                "is_punch_exempt": 1,
                "count_as_attendance": 1,
                "daily_allowance": _allowance(e, ttype),
                "currency": currency,
                "cost_center_code": _cc(e),
                "approve_status": approve,
                "approver_id": _approver(e),
                "foreign_affairs_no": fa_no,
                "actual_diff_note": "" if approve != "已完成" or rng.random() > 0.12
                else rng.choice(["实际提前一天返回", "客户临时调整会期，行程缩短一天",
                                 "增访一家客户，返程顺延"]),
                "_first": first, "_last": last, "_type": ttype,
            })
    return rows, day_map


# ==================================================================
# 7. POP06 加班单
# ==================================================================
def build_overtime(pop, group_of, leave_map, trip_map, rng):
    """加班单：工作日延时为主，休息日/节假日为少量；与打卡晚走同源。

    审批状态不做成全部"已通过"——草稿、审批中、被驳回都要有，
    否则加班费核算永远等于申请值，看不出审批环节的价值。
    """
    rows, ot_map, grant, seq = [], {}, {}, {}
    ot_grant_by_emp = {}

    # 目标口径是"某职能每个工作日发生加班的概率"（tech 15%、review 25%、
    # sales 20%、hr/fin 5%）。但只有既没请假也没出差的日子才可能加班，
    # 直接拿目标值当抽样概率会系统性偏低（实测只有目标的 5-8 成）。
    # 所以先用该员工在这个窗口里的可加班天数占比做分母还原一次。
    for e in pop:
        eid = e["emp_id"]
        hire = e["hire_date"]
        f = _func(e)
        target = OT_DAY_RATE.get(f, 0.08)
        reasons = OT_REASONS.get(f, OT_REASON_DEFAULT)
        gid = group_of[eid]["attendance_group_id"]
        is_roster = gid in ROTATION
        month_ot = {}
        avail_total = [d for d in BIZ_DAYS if d >= max(hire, C.FY_START)]
        if not avail_total:
            continue
        free = sum(1 for d in avail_total
                   if (eid, d) not in leave_map and (eid, d) not in trip_map)
        rate = min(0.92, target * len(avail_total) / max(1, free))

        # ---- 工作日延时加班 ----
        for d in BIZ_DAYS:
            if d < max(hire, C.FY_START):
                continue
            if (eid, d) in leave_map or (eid, d) in trip_map:
                continue
            if rng.random() > rate:
                continue
            mk = _ym(d)
            if month_ot.get(mk, 0.0) > 34.0:
                continue
            if is_roster:
                # 轮班组本来就是 8-20 点 10 小时班，延时只补 1-2 小时，
                # 不像固定班那样从 18:30 一直加到 21 点
                hours = K.pick(rng, [(0.5, 0.30), (1.0, 0.44), (1.5, 0.18), (2.0, 0.08)])
            else:
                hours = K.pick(rng, [(1.0, 0.10), (1.5, 0.22), (2.0, 0.30),
                                     (2.5, 0.20), (3.0, 0.12), (4.0, 0.06)])
            if f == "review":
                hours = min(4.0, hours + 0.5)
            # 轮班组的下班点是 20:00，延时从 20:00 起算；固定班从 18:30 起算
            base_end = 20 * 60 if is_roster else 18 * 60 + 30
            start_min = base_end + rng.choice([0, 15, 30, 45, 60])
            end_min = min(start_min + int(hours * 60), 23 * 60 + 45)
            real_h = round((end_min - start_min) / 60.0, 2)
            if real_h < 1.0:
                continue
            comp = K.pick(rng, [("调休", 0.56), ("加班费", 0.38), ("不补偿", 0.06)])
            approve = K.pick(rng, [("已通过", 0.86), ("审批中", 0.05),
                                   ("已驳回", 0.04), ("已撤销", 0.03), ("草稿", 0.02)])
            ot_map[(eid, d)] = {
                "type": "工作日延时加班", "hours": real_h,
                "start": start_min, "end": end_min, "coef": 1.5,
                "comp": comp, "approved": approve == "已通过",
            }
            month_ot[mk] = round(month_ot.get(mk, 0.0) + real_h, 2)
            if comp == "调休" and approve == "已通过":
                grant.setdefault(eid, {})
                grant[eid][mk] = round(grant[eid].get(mk, 0.0) + real_h / 8.0, 2)

            seq[mk] = seq.get(mk, 0) + 1
            rows.append({
                "overtime_id": "OT_%s_%06d" % (mk.replace("-", ""), seq[mk]),
                "emp_id": eid,
                "org_id": e["org_id"],
                "overtime_date": d,
                "overtime_type": "工作日延时加班",
                "start_time": _ts(d, start_min),
                "end_time": _ts(d, end_min),
                "applied_hours": round(real_h + rng.choice([0, 0, 0.5]), 2),
                "approved_hours": real_h if approve == "已通过"
                else (round(real_h * 0.75, 2) if approve == "审批中" else ""),
                "actual_hours": round(real_h + rng.uniform(-0.35, 0.4), 2)
                if approve == "已通过" else "",
                "compensation_type": comp,
                "overtime_coefficient": 1.5 if comp == "加班费" else 0.0,
                "overtime_reason": rng.choice(reasons),
                "related_ticket_no": ("REL-%d%02d-%04d" % (d.year, d.month, rng.randint(1, 99))
                                      if "发布" in reasons[0] or f in ("sre", "tech")
                                      and rng.random() < 0.4 else ""),
                "approver_id": _approver(e),
                "approve_status": approve,
                "approve_time": _ts(d, 21 * 60 + rng.randint(0, 150))
                if approve in ("已通过", "已驳回") else "",
                "settlement_month": mk if comp == "调休" else _ym(K.add_months(d, 1)),
                "is_statutory_holiday": 0,
            })

        # ---- 休息日加班 / 值班 ----
        if WEEKEND_DAYS:
            for _ in range(K.pick(rng, [(0, 0.58), (1, 0.28), (2, 0.11), (3, 0.03)])):
                d = rng.choice(WEEKEND_DAYS)
                if d < max(hire, C.FY_START) or (eid, d) in leave_map:
                    continue
                if (eid, d) in ot_map:
                    continue
                hours = K.pick(rng, [(3.0, 0.20), (4.0, 0.30), (6.0, 0.28), (8.0, 0.22)])
                start_min = 9 * 60 + rng.randint(0, 90)
                if is_roster and f in ("review", "sre", "cs"):
                    otype, coef = "值班", 0.0
                    comp = "调休"
                else:
                    otype, coef = "休息日加班", 2.0
                    comp = K.pick(rng, [("调休", 0.68), ("加班费", 0.32)])
                approve = K.pick(rng, [("已通过", 0.90), ("已驳回", 0.05),
                                       ("审批中", 0.05)])
                ot_map[(eid, d)] = {
                    "type": otype, "hours": hours, "start": start_min,
                    "end": start_min + int(hours * 60), "coef": coef,
                    "comp": comp, "approved": approve == "已通过",
                }
                mk = _ym(d)
                seq[mk] = seq.get(mk, 0) + 1
                if comp == "调休" and approve == "已通过":
                    grant.setdefault(eid, {})
                    grant[eid][mk] = round(grant[eid].get(mk, 0.0) + hours / 8.0, 2)
                rows.append({
                    "overtime_id": "OT_%s_%06d" % (mk.replace("-", ""), seq[mk]),
                    "emp_id": eid,
                    "org_id": e["org_id"],
                    "overtime_date": d,
                    "overtime_type": otype,
                    "start_time": _ts(d, start_min),
                    "end_time": _ts(d, start_min + int(hours * 60)),
                    "applied_hours": hours,
                    "approved_hours": hours if approve == "已通过" else "",
                    "actual_hours": round(hours + rng.uniform(-0.5, 0.4), 2)
                    if approve == "已通过" else "",
                    "compensation_type": comp,
                    "overtime_coefficient": coef if comp != "调休" else 0.0,
                    "overtime_reason": rng.choice([
                        "周末大促保障值守，盯核心链路指标",
                        "客户上线窗口只有周末可用",
                        "季度发布窗口，配合全量回归"]),
                    "related_ticket_no": "",
                    "approver_id": _approver(e),
                    "approve_status": approve,
                    "approve_time": _ts(d - timedelta(days=1), 18 * 60),
                    "settlement_month": mk,
                    "is_statutory_holiday": 0,
                })

        # ---- 法定节假日加班：只给值班性质岗位 ----
        if f in ("sre", "cs", "review", "tech") and HOLIDAY_WEEKDAYS and rng.random() < 0.25:
            d = rng.choice(HOLIDAY_WEEKDAYS)
            if d >= max(hire, C.FY_START) and (eid, d) not in leave_map:
                hours = K.pick(rng, [(4.0, 0.35), (8.0, 0.65)])
                mk = _ym(d)
                seq[mk] = seq.get(mk, 0) + 1
                start_min = 9 * 60
                ot_map[(eid, d)] = {
                    "type": "法定节假日加班", "hours": hours, "start": start_min,
                    "end": start_min + int(hours * 60), "coef": 3.0,
                    "comp": "加班费", "approved": True,
                }
                rows.append({
                    "overtime_id": "OT_%s_%06d" % (mk.replace("-", ""), seq[mk]),
                    "emp_id": eid,
                    "org_id": e["org_id"],
                    "overtime_date": d,
                    "overtime_type": "法定节假日加班",
                    "start_time": _ts(d, start_min),
                    "end_time": _ts(d, start_min + int(hours * 60)),
                    "applied_hours": hours,
                    "approved_hours": hours,
                    "actual_hours": hours,
                    "compensation_type": "加班费",
                    "overtime_coefficient": 3.0,
                    "overtime_reason": "法定节假日值班，保障线上服务可用性与客户 SLA",
                    "related_ticket_no": "",
                    "approver_id": _approver(e),
                    "approve_status": "已通过",
                    "approve_time": _ts(d - timedelta(days=2), 17 * 60),
                    "settlement_month": mk,
                    "is_statutory_holiday": 1,
                })
        if grant.get(eid):
            ot_grant_by_emp[eid] = grant[eid]
    return rows, ot_map, ot_grant_by_emp


# ==================================================================
# 8. POP03 排班
# ==================================================================
def build_schedules(pop, group_of, punch_set, shift_by_code, rng):
    """排班明细：轮班组逐日排（含休息日），打卡样本群按工作日排，其余人不排。

    固定班/弹性班员工的出勤按考勤组默认班次判定，不需要逐日排班记录；
    这是很多 HR 系统上线后的真实数据形态，也让 POP03 从 60 万压到 5 万。
    """
    rows, index = [], {}
    seq = 0
    for e in pop:
        eid = e["emp_id"]
        g = group_of[eid]
        gid = g["attendance_group_id"]
        rotation = ROTATION.get(gid)
        is_roster = rotation is not None
        if not is_roster and eid not in punch_set:
            continue
        start = max(e["hire_date"], C.FY_START)
        if start > C.REF_DATE:
            continue
        days = ALL_DAYS if is_roster else BIZ_DAYS
        for d in days:
            if d < start:
                continue
            biz = K.is_biz_day(d)
            if not biz and not is_roster:
                continue
            if is_roster:
                code = rotation[d.isocalendar()[1] % len(rotation)]
            else:
                code = g["_def"]["shift"]
            s = shift_by_code[code]
            if biz:
                p_start, p_end = s["_start"], s["_end_abs"]
                p_hours = s["_std"]
                stype, is_rest, holiday = "正常班", 0, 0
                if rng.random() < 0.006:
                    stype = "培训"
            else:
                p_start = p_end = 0
                p_hours = 0.0
                stype, is_rest = "休假", 1
                holiday = 1 if K.is_holiday(d) else 0
            seq += 1
            row = {
                "schedule_id": "SCH%09d" % seq,
                "emp_id": eid,
                "org_id": e["org_id"],
                "schedule_date": d,
                "shift_code": code if biz else "",
                "plan_start_time": _ts(d, p_start) if biz else "",
                "plan_end_time": _ts(d, p_end) if biz else "",
                "plan_hours": p_hours,
                "schedule_type": stype,
                "is_rest_day": is_rest,
                "is_statutory_holiday": holiday,
                "attendance_group_id": gid,
                "swap_from_emp_id": "",
                "schedule_source": "系统按班次自动生成",
                "publish_status": K.pick(rng, [("已发布", 0.975), ("草稿", 0.017),
                                               ("已撤回", 0.008)]),
                "publish_time": _ts(d - timedelta(days=rng.choice([3, 5, 7])), 10 * 60),
                "adjust_reason": "",
            }
            if biz and is_roster and rng.random() < 0.024:
                row["schedule_type"] = "换班"
                row["schedule_source"] = "员工自助换班"
                row["adjust_reason"] = rng.choice([
                    "项目上线值守，与同事互换夜班", "家中有事，申请换班",
                    "与培训时间冲突调班"])
            rows.append(row)
            if biz:
                index[(eid, d)] = row
    return rows, index


# ==================================================================
# 9. POP04 打卡 / POP05 日汇总 / POP11 异常
# ==================================================================
PUNCH_CHANNELS = [("考勤机人脸", 0.44), ("APP_GPS", 0.27), ("APP_WIFI", 0.16),
                  ("工卡闸机", 0.10), ("网页补录", 0.03)]

TRIP_STATUS = {"国内出差": "出差", "海外出差": "出差", "客户驻场": "出差",
               "外派常驻": "出差", "市内公出": "外勤", "居家办公": "居家办公"}

APPEAL_REASONS = ["当日客户现场会议，返程途中忘记打卡",
                  "考勤机故障，同事可作证并已报修",
                  "地铁故障导致晚到，有运营方延误证明",
                  "已在 OA 提交外出申请，考勤系统未同步"]


def _punch_meta(e, loc, rng):
    """打卡渠道/设备/定位：同一个人长期用同一台设备，不逐日随机。"""
    ch = K.pick(rng, PUNCH_CHANNELS)
    city, lat0, lng0, _ = LOC_INFO.get(loc, ("北京", 39.9042, 116.4074, ""))
    tail = int(e["emp_id"][-4:]) if e["emp_id"][-4:].isdigit() else 1234
    if ch in ("考勤机人脸", "工卡闸机"):
        dev = "%s-%s-%02d" % ("FACE" if ch == "考勤机人脸" else "GATE",
                              _fence_of(loc).replace("GF-", "") or "HQ", tail % 9 + 1)
        lon = lat = acc = ""
    elif ch == "APP_WIFI":
        dev = "MB-%04d" % tail
        lon = lat = acc = ""
    elif ch == "网页补录":
        dev, lon, lat, acc = "", "", "", ""
    else:
        dev = "MB-%04d" % tail
        lon = round(lng0 + rng.uniform(-0.0040, 0.0040), 6)
        lat = round(lat0 + rng.uniform(-0.0030, 0.0030), 6)
        acc = rng.choice([12, 18, 25, 32, 45, 60, 120])
    return ch, dev, lon, lat, acc


def build_daily_and_punches(pop, group_of, shift_by_code, leave_map, trip_map,
                            ot_map, sched_index, punch_set, rng):
    """日汇总 + 打卡流水 + 异常申诉。

    POP05 只覆盖工作日（应出勤日）；休息日只出现在排班与加班单里，
    这样"出勤天数 ≤ 当月工作日数"天然成立。
    """
    rows05, rows04, rows11 = [], [], []
    month_work = {}

    for e in pop:
        eid = e["emp_id"]
        loc = e.get("work_location_code", "")
        g = group_of[eid]
        gid = g["attendance_group_id"]
        cohort = eid in punch_set
        start = max(e["hire_date"], C.FY_START)
        if start > C.REF_DATE:
            continue
        ch, dev, b_lon, b_lat, b_acc = _punch_meta(e, loc, rng)
        fence = _fence_of(loc)
        handler = e.get("hrbp_emp_id") or _approver(e)

        for d in BIZ_DAYS:
            if d < start:
                continue
            mk = "%04d-%02d" % (d.year, d.month)
            leave = leave_map.get((eid, d))
            trip = trip_map.get((eid, d))
            ot = ot_map.get((eid, d))
            sched = sched_index.get((eid, d))
            code = (sched["shift_code"] if sched and sched["shift_code"]
                    else g["_def"]["shift"])
            s = shift_by_code[code]
            p_start, p_end = s["_start"], s["_end_abs"]
            p_hours = s["_std"]
            thr = s["_late"] + s["_flex"]
            ethr = s["_early"]

            first_in = last_out = ""
            actual = leave_h = trip_h = ot_h = 0.0
            late = early = 0
            absent = 0.0
            makeup = 0
            status = "正常"
            exc = None
            punch_specs = []

            if leave and leave[1] >= 8.0:
                # 全天请假：不产生打卡，也不算旷工
                status = "请假"
                leave_h = round(min(8.0, leave[1]), 2)
            elif trip:
                status = TRIP_STATUS.get(trip[0], "出差")
                trip_h = round(trip[1], 2)
            else:
                # ---- 到岗时间：以班次开始为均值的高斯，弹性班窗口更宽 ----
                if s["_flex"]:
                    in_min = p_start + int(rng.gauss(20, 42))
                else:
                    in_min = p_start + int(rng.gauss(-4, 9))
                in_min = max(p_start - 70, min(in_min, p_start + 145))
                out_min = p_end + int(rng.gauss(18, 26))
                if ot and ot["approved"] and ot["comp"] != "不补偿":
                    out_min = max(out_min, ot["end"])

                # 半天假：上午/下午请半天，其余时间照常上班
                half_leave = leave is not None and leave[1] < 8.0
                if half_leave:
                    status = "请假"
                    leave_h = round(leave[1], 2)
                    if rng.random() < 0.5:
                        in_min = p_start + 240 + int(rng.gauss(0, 20))
                    else:
                        out_min = p_end - 240 + int(rng.gauss(0, 20))
                    if out_min - in_min < 180:
                        out_min = in_min + 180

                dice = rng.random()
                if dice < 0.0020:
                    # 整天没有任何有效打卡
                    if rng.random() < 0.32:
                        makeup = 1
                        status = "请假" if half_leave else "正常"
                        actual = round(min(p_hours, (out_min - in_min - s["_break"]) / 60.0), 2)
                        first_in = _ts(d, in_min)
                        last_out = _ts(d, out_min)
                        punch_specs = [(in_min, "上班", 1), (out_min, "下班", 1)]
                    else:
                        status = "未打卡异常"
                        absent = p_hours
                        exc = ("未打卡", None, int(round(p_hours * 60)),
                               "系统未捕获当日有效打卡，且无请假/出差/补卡审批记录")
                elif dice < 0.0029:
                    status = "旷工"
                    absent = p_hours
                    exc = ("旷工", None, int(round(p_hours * 60)),
                           "当日无打卡、无审批单，且前一工作日亦未到岗，按旷工认定")
                else:
                    late = max(0, in_min - p_start - thr)
                    early = max(0, p_end - out_min - ethr)
                    if half_leave:
                        status = "请假"
                        late = early = 0
                    elif late and early:
                        status = "迟到且早退"
                    elif late:
                        status = "迟到"
                    elif early:
                        status = "早退"
                    else:
                        status = "正常"
                    actual = round(max(0.0, (out_min - in_min - s["_break"]) / 60.0), 2)
                    actual = min(actual, 11.5)
                    if status == "请假":
                        actual = min(actual, round(8.0 - leave_h, 2) + 0.5)
                    first_in = _ts(d, in_min)
                    last_out = _ts(d, out_min)
                    punch_specs = [(in_min, "上班", 0)]
                    # 午休出入：跨度够长才记，这是"单人单日 2~4 次打卡"的来源
                    if (out_min - in_min) >= 7 * 60 and rng.random() < 0.72:
                        lunch = p_start + 3 * 60 + rng.randint(-12, 18)
                        if in_min + 120 < lunch < out_min - 150:
                            punch_specs.append((lunch, "外出", 0))
                            punch_specs.append(
                                (lunch + s["_break"] + rng.randint(-8, 12), "返回", 0))
                    if ot and ot["approved"] and rng.random() < 0.45:
                        punch_specs.append((out_min, "加班下班", 0))
                    else:
                        punch_specs.append((out_min, "下班", 0))
                    if late and rng.random() < 0.58:
                        exc = ("迟到", in_min, int(late),
                               "首次有效上班打卡 %02d:%02d 晚于计划 %02d:%02d 加 %d 分钟宽限"
                               % (in_min // 60, in_min % 60, p_start // 60, p_start % 60, thr))
                    elif early and rng.random() < 0.50:
                        exc = ("早退", out_min, int(early),
                               "末次下班打卡 %02d:%02d 早于计划 %02d:%02d 超 %d 分钟"
                               % (out_min // 60, out_min % 60, p_end // 60, p_end % 60, ethr))

                # ---- 加班工时与本日实际工时同源 ----
                if ot and ot["approved"]:
                    ot_h = float(ot["hours"])
                    if status in ("旷工", "未打卡异常"):
                        ot_h = 0.0
                # 月度总工时封顶 230 小时（合规上限，超出部分不认）
                # 关键：上限是"每人每月"的，键必须带 emp_id。原来只用 mk 作键，
                # 等于全公司共享一个 230 小时池子——当月第 29 个员工日之后所有人
                # 的 actual_work_hours 都被压成 0（真实数据 122462 行只剩 290 行有值）。
                mwk = (eid, mk)
                cap = month_work.get(mwk, 0.0)
                if cap + actual + ot_h > 230.0:
                    ot_h = max(0.0, round(230.0 - cap - actual, 2))
                    if ot_h < 0.25:
                        ot_h = 0.0
                    # 加班压完还超，只能压正班工时（月内先到先得，先超标的那天让位）
                    if cap + actual + ot_h > 230.0:
                        actual = max(0.0, round(230.0 - cap - ot_h, 2))
                month_work[mwk] = round(cap + actual + ot_h, 2)

            absent = round(max(0.0, p_hours - actual - leave_h - trip_h), 2) \
                if status in ("未打卡异常", "旷工") else 0.0

            rows05.append({
                "attendance_daily_id": _hid("AD", eid, d),
                "emp_id": eid,
                "org_id": e["org_id"],
                "attendance_date": d,
                "attendance_group_id": gid,
                "shift_code": code,
                "should_attend": 1,
                "first_in_time": first_in,
                "last_out_time": last_out,
                "actual_work_hours": round(actual, 2),
                "overtime_hours": round(ot_h, 2),
                "leave_hours": round(leave_h, 2),
                "trip_hours": round(trip_h, 2),
                "late_minutes": int(late),
                "early_leave_minutes": int(early),
                "absent_hours": absent,
                "makeup_punch_count": makeup,
                "attendance_status": status,
                "is_abnormal": 1 if status in ("迟到", "早退", "迟到且早退", "旷工",
                                               "未打卡异常") else 0,
                "exception_count": 0,
                "calc_batch_id": "ATT_CALC_%s001" % _ymd(d),
                "calc_time": _ts(d + timedelta(days=1), 2 * 60 + 15),
            })

            # ---- POP11 异常申诉 ----
            if exc:
                etype, etime, emins, basis = exc
                appealed = 1 if rng.random() < 0.38 else 0
                if etype == "未打卡":
                    result = K.pick(rng, [("申诉成立", 0.55), ("申诉不成立", 0.12),
                                          ("部分成立", 0.13), ("超时未处理", 0.20)])
                elif etype == "迟到":
                    result = K.pick(rng, [("申诉不成立", 0.62), ("申诉成立", 0.18),
                                          ("部分成立", 0.12), ("超时未处理", 0.08)])
                else:
                    result = K.pick(rng, [("申诉不成立", 0.55), ("部分成立", 0.20),
                                          ("申诉成立", 0.15), ("超时未处理", 0.10)])
                if not appealed:
                    result = "待处理" if rng.random() < 0.22 else "申诉不成立"
                if result == "申诉成立":
                    adj = K.pick(rng, [("正常", 0.60), ("出差", 0.15), ("外勤", 0.10),
                                       ("居家办公", 0.10), ("请假", 0.05)])
                elif result == "部分成立":
                    adj = K.pick(rng, [("正常", 0.50), ("不计考勤", 0.50)])
                elif result == "申诉不成立":
                    adj = "仍为异常"
                else:
                    adj = ""
                affects = 1 if adj in ("正常", "请假", "出差", "外勤", "居家办公") else 0
                rows11.append({
                    "exception_id": _hid("EXC", eid, d, etype),
                    "emp_id": eid,
                    "schedule_id": sched["schedule_id"] if sched else "",
                    "attendance_date": d,
                    "exception_type": etype,
                    "exception_time": _ts(d, etime) if etime is not None else "",
                    "exception_minutes": int(emins),
                    "judge_basis": basis,
                    "is_appealed": appealed,
                    "appeal_time": _ts(min(C.REF_DATE,
                                           d + timedelta(days=rng.choice([1, 1, 2, 3]))),
                                       20 * 60 + rng.randint(0, 180)) if appealed else "",
                    "appeal_reason": rng.choice(APPEAL_REASONS) if appealed else "",
                    "handle_result": result,
                    "handler_id": handler if result != "待处理" else "",
                    "handle_time": _ts(min(C.REF_DATE,
                                           d + timedelta(days=rng.choice([2, 3, 4, 5]))),
                                       11 * 60 + rng.randint(0, 300))
                    if result not in ("待处理", "超时未处理") else "",
                    "adjusted_status": adj,
                    "affects_payroll": affects,
                    "payroll_recalc_batch": "PAY_CALC_%s01" % _ymd(d)[:6] if affects else "",
                })
                rows05[-1]["exception_count"] = 1

            # ---- POP04 打卡流水（仅样本群） ----
            if cohort and punch_specs:
                for i, item in enumerate(sorted(punch_specs, key=lambda x: x[0])):
                    mnt, ptype = item[0], item[1]
                    manual = item[2] if len(item) > 2 else 0
                    is_valid, reason = 1, "无"
                    within = ""
                    if ch == "APP_GPS":
                        within = 1 if rng.random() < 0.955 else 0
                        if not within:
                            is_valid, reason = 0, "超出考勤范围"
                    elif ch in ("APP_WIFI", "考勤机人脸", "工卡闸机"):
                        within = 1
                    if rng.random() < 0.0035 and is_valid:
                        is_valid, reason = 0, "重复打卡"
                    if ch == "网页补录" and rng.random() < 0.06:
                        is_valid, reason = 0, "网络补录超时"
                    rows04.append({
                        "punch_id": _hid("PN", eid, d, i, mnt),
                        "emp_id": eid,
                        "schedule_id": sched["schedule_id"] if sched else "",
                        "punch_date": d,
                        "punch_time": _ts(d, mnt),
                        "punch_type": ptype,
                        "punch_channel": ch,
                        "device_id": dev,
                        "gps_longitude": b_lon if ch == "APP_GPS" else "",
                        "gps_latitude": b_lat if ch == "APP_GPS" else "",
                        "gps_accuracy_meters": b_acc if ch == "APP_GPS" else "",
                        "fence_code": fence if ch in ("APP_GPS", "APP_WIFI") else "",
                        "is_within_fence": within,
                        "is_valid": is_valid,
                        "invalid_reason": reason,
                        "ip_address": ("10.%d.%d.%d" % (rng.randint(20, 60),
                                                        rng.randint(0, 255),
                                                        rng.randint(2, 250))
                                       if ch in ("APP_WIFI", "网页补录") else ""),
                        "app_version": ("5.%d.%d" % (rng.randint(9, 14), rng.randint(0, 9))
                                        if ch.startswith("APP") else ""),
                        "is_face_verified": 1 if ch == "考勤机人脸" else 0,
                        "is_manual_entry": manual,
                    })

    # ---- 休息日加班的打卡（仅样本群，属"班次外打卡"，不参与日汇总） ----
    # 先按人把休息日加班单归集，避免对 1000 人 × 上万张单据做嵌套扫描
    weekend_ot = {}
    for (emp, day), info in ot_map.items():
        if not K.is_biz_day(day):
            weekend_ot.setdefault(emp, []).append((day, info))
    for e in pop:
        eid = e["emp_id"]
        if eid not in punch_set or eid not in weekend_ot:
            continue
        loc = e.get("work_location_code", "")
        ch, dev, b_lon, b_lat, b_acc = _punch_meta(e, loc, rng)
        fence = _fence_of(loc)
        for day, info in weekend_ot[eid]:
            if day < max(e["hire_date"], C.FY_START):
                continue
            sched = sched_index.get((eid, day))
            for i, (mnt, ptype) in enumerate([(info["start"], "加班上班"),
                                              (info["end"], "加班下班")]):
                rows04.append({
                    "punch_id": _hid("PN", eid, day, i, mnt),
                    "emp_id": eid,
                    "schedule_id": sched["schedule_id"] if sched else "",
                    "punch_date": day,
                    "punch_time": _ts(day, mnt),
                    "punch_type": ptype,
                    "punch_channel": ch,
                    "device_id": dev,
                    "gps_longitude": b_lon if ch == "APP_GPS" else "",
                    "gps_latitude": b_lat if ch == "APP_GPS" else "",
                    "gps_accuracy_meters": b_acc if ch == "APP_GPS" else "",
                    "fence_code": fence if ch in ("APP_GPS", "APP_WIFI") else "",
                    "is_within_fence": 1 if ch in ("APP_GPS", "APP_WIFI") else "",
                    "is_valid": 1,
                    "invalid_reason": "无",
                    "ip_address": "",
                    "app_version": ("5.%d.0" % rng.randint(9, 14)
                                    if ch.startswith("APP") else ""),
                    "is_face_verified": 1 if ch == "考勤机人脸" else 0,
                    "is_manual_entry": 0,
                })
    return rows05, rows04, rows11


# ==================================================================
# 10. POP18 技能字典
# ==================================================================
# (编码族, 族中文, 分类, [(编码后缀, 技能名, 定义, 是否硬技能, 是否核心, 是否稀缺, 半衰月)])
SKILL_FAMILIES = [
    ("ENG", "编程语言", "编程语言", [
        ("0001", "Python", "能写出可维护的服务与数据处理脚本，熟悉类型标注与虚拟环境管理", 1, 1, 0, 60),
        ("0002", "Go", "熟练使用 goroutine/channel 与标准库，能定位内存与并发问题", 1, 1, 0, 72),
        ("0003", "Java", "熟悉 JVM 内存模型与 Spring 生态，能做线程池与 GC 调优", 1, 1, 0, 84),
        ("0004", "TypeScript", "能设计类型边界清晰的模块，熟悉泛型与严格模式迁移", 1, 1, 0, 60),
        ("0005", "Rust", "理解所有权与生命周期，能在生产环境处理异步与 FFI", 1, 0, 1, 60),
        ("0006", "C++", "熟悉现代 C++ 内存管理与模板，能做性能剖析", 1, 0, 1, 96),
        ("0007", "SQL", "能写多表关联与窗口函数，读懂执行计划并优化慢查询", 1, 1, 0, 120),
        ("0008", "Shell", "编写健壮的运维脚本，处理信号与失败重试", 1, 0, 0, 120),
    ]),
    ("BAC", "后端技术", "后端技术", [
        ("0101", "微服务架构", "能做服务拆分边界判断、接口契约治理与依赖收敛", 1, 1, 0, 48),
        ("0102", "分布式事务", "掌握 TCC/ saga/ 本地消息表等方案与各自失败场景", 1, 1, 1, 60),
        ("0103", "Kafka 消息队列", "能做分区规划、消费位点管理与积压治理", 1, 1, 0, 48),
        ("0104", "Redis 缓存设计", "熟悉数据结构选型、缓存击穿/雪崩防护与热 key 治理", 1, 1, 0, 48),
        ("0105", "gRPC 服务通信", "能设计 proto 契约、处理超时重试与流式场景", 1, 0, 0, 48),
        ("0106", "服务网格 Istio", "能做流量切分、熔断限流配置与故障注入演练", 1, 0, 1, 36),
        ("0107", "事件驱动架构", "设计领域事件与最终一致性补偿链路", 1, 0, 1, 48),
    ]),
    ("FED", "前端技术", "前端技术", [
        ("0201", "React", "掌握状态管理与渲染性能优化，能拆分可复用组件", 1, 1, 0, 36),
        ("0202", "Vue", "熟悉响应式原理与组合式 API，能做复杂表单工程", 1, 1, 0, 36),
        ("0203", "小程序开发", "熟悉多端适配与分包加载，处理审核合规问题", 1, 0, 0, 30),
        ("0204", "前端工程化", "搭建构建流水线、做产物体积与首屏指标治理", 1, 1, 0, 30),
        ("0205", "Web 性能优化", "用真实用户指标定位瓶颈，落地懒加载与资源分级", 1, 0, 0, 30),
    ]),
    ("DAT", "数据与算法", "数据与算法", [
        ("0301", "数据仓库分层建模", "能设计 ODS/DWD/DWS 分层与维度建模，控制口径漂移", 1, 1, 0, 60),
        ("0302", "Spark 开发", "能做宽依赖调优、数据倾斜处理与资源规划", 1, 1, 0, 48),
        ("0303", "Flink 实时计算", "掌握水位线、状态后端与 exactly-once 落地", 1, 1, 1, 42),
        ("0304", "机器学习工程", "完成特征工程、训练流水线与线上推理服务化", 1, 1, 1, 36),
        ("0305", "大模型微调", "掌握 SFT/LoRA 数据构造、评测与推理成本控制", 1, 1, 1, 18),
        ("0306", "RAG 检索增强", "设计切分策略、混合检索与召回评估闭环", 1, 1, 1, 18),
        ("0307", "向量检索", "熟悉索引选型、召回率与延迟的权衡", 1, 0, 1, 24),
        ("0308", "推荐系统", "掌握召回/排序链路与冷启动策略", 1, 0, 1, 36),
        ("0309", "A/B 实验设计", "能定假设、算样本量与判读显著性，避免多重比较陷阱", 1, 1, 1, 60),
    ]),
    ("OPS", "云与运维", "云与运维", [
        ("0401", "Kubernetes", "能做工作负载编排、资源配额与滚动发布治理", 1, 1, 0, 42),
        ("0402", "容器化与镜像治理", "设计多阶段构建与镜像瘦身、漏洞扫描流程", 1, 1, 0, 42),
        ("0403", "Terraform 基础设施即代码", "用模块化管理多云资源，做状态与环境隔离", 1, 0, 0, 36),
        ("0404", "可观测性建设", "搭建指标/日志/链路三件套并定义告警分级", 1, 1, 0, 36),
        ("0405", "云成本优化", "识别闲置资源与计费模型错配，落地降本措施", 1, 0, 1, 24),
        ("0406", "CI/CD 流水线", "设计分环境发布、灰度与回滚机制", 1, 1, 0, 36),
    ]),
    ("QAS", "测试与质量", "测试与质量", [
        ("0501", "自动化测试", "搭建分层测试金字塔并治理不稳定用例", 1, 1, 0, 48),
        ("0502", "性能测试", "设计压测场景、分析瓶颈定位到具体资源", 1, 1, 0, 48),
        ("0503", "混沌工程", "设计故障注入实验并验证系统韧性假设", 1, 0, 1, 36),
    ]),
    ("SEC", "安全", "安全", [
        ("0601", "渗透测试", "按 OWASP 清单开展测试并输出可修复的整改建议", 1, 1, 1, 36),
        ("0602", "数据安全合规", "熟悉个保法/数据出境要求，落地分类分级与脱敏", 1, 1, 1, 30),
        ("0603", "等级保护测评", "理解等保 2.0 控制项与整改落地", 1, 0, 0, 48),
    ]),
    ("PRD", "产品设计", "产品设计", [
        ("0701", "需求分析", "从场景与目标出发拆解需求，识别伪需求", 0, 1, 0, 60),
        ("0702", "产品原型设计", "用低保真到高保真原型快速验证方案", 0, 0, 0, 48),
        ("0703", "用户研究", "设计访谈与可用性测试，提炼可执行结论", 0, 1, 0, 60),
        ("0704", "交互设计", "掌握信息架构、交互规范与设计系统落地", 1, 0, 0, 48),
        ("0705", "数据分析取数", "能用 SQL 与看板自助回答业务问题", 1, 1, 0, 60),
    ]),
    ("PMO", "项目管理", "项目管理", [
        ("0801", "敏捷项目管理", "组织迭代规划、站会与回顾，管理需求池优先级", 0, 1, 0, 60),
        ("0802", "项目风险管理", "识别关键路径与依赖，制定可执行的缓解措施", 0, 1, 0, 60),
        ("0803", "交付实施方法", "掌握割接方案、验收标准与客户沟通节奏", 0, 1, 0, 60),
    ]),
    ("BIZ", "业务领域", "业务领域", [
        ("0901", "SaaS 商业化", "理解订阅计费、增购与流失结构，能做定价测算", 0, 1, 0, 60),
        ("0902", "客户成功运营", "搭建健康度模型与续约预警机制", 0, 1, 0, 60),
        ("0903", "内容审核运营", "制定审核标准与质检抽样方案，处理申诉与误判", 0, 1, 0, 60),
        ("0904", "海外市场拓展", "熟悉区域渠道规则、合规要求与本地化落地", 0, 0, 1, 48),
        ("0905", "财务分析", "能做预算编制、差异归因与经营分析报告", 0, 0, 0, 60),
        ("0906", "招聘全流程", "掌握岗位画像、结构化面试与 offer 谈判", 0, 0, 0, 60),
    ]),
    ("SOFT", "软技能", "软技能", [
        ("1001", "结构化表达", "结论先行、分层论证，能在有限时间讲清复杂问题", 0, 1, 0, 120),
        ("1002", "跨部门协作", "能对齐目标与边界，推动无汇报关系的协作落地", 0, 1, 0, 120),
        ("1003", "团队辅导", "通过提问与反馈帮助成员提升，而非直接代做", 0, 0, 1, 120),
        ("1004", "商务谈判", "识别双方底线与交换条件，设计让步节奏", 0, 0, 1, 120),
    ]),
    ("LAN", "语言能力", "语言能力", [
        ("1101", "商务英语", "主持跨时区会议、撰写方案与合同条款沟通", 0, 0, 1, 120),
        ("1102", "法语", "能进行日常商务沟通与文档阅读", 0, 0, 1, 180),
    ]),
]

# 布尔型技能（只区分会/不会）
BINARY_SKILLS = {"0603", "0203", "0403"}


def build_skills():
    """技能字典：按族号+序号编码，含五级行为描述，供技能矩阵与配人使用。"""
    rows = []
    for fam_code, fam_cn, cat, items in SKILL_FAMILIES:
        for (seq, name, definition, hard, core, scarce, half_life) in items:
            code = "SK_%s_%s" % (fam_code, seq)
            binary = seq in BINARY_SKILLS
            scale = "布尔型（会/不会）" if binary else "L1-L5 五级"
            lv = [] if binary else [
                "了解概念，能在指导下完成简单任务",
                "能独立完成常规任务，遇到边界情况需要确认",
                "能独立负责模块，产出可作为他人参考",
                "能设计方案并解决非标问题，能指导他人",
                "能定义团队标准、主导跨团队技术决策",
            ]
            rows.append({
                "skill_code": code,
                "skill_name": name,
                "skill_category": cat,
                "skill_definition": definition,
                "level_scale": scale,
                "level1_desc": "" if binary else lv[0],
                "level2_desc": "" if binary else lv[1],
                "level3_desc": "" if binary else lv[2],
                "level4_desc": "" if binary else lv[3],
                "level5_desc": "" if binary else lv[4],
                "is_hard_skill": hard,
                "is_core_skill": core,
                "is_scarce": scarce,
                "half_life_months": half_life,
                "related_job_family": {
                    "ENG": "JF-TECH", "BAC": "JF-TECH", "FED": "JF-TECH",
                    "DAT": "JF-ALGO", "OPS": "JF-TECH", "QAS": "JF-QA",
                    "SEC": "JF-SEC", "PRD": "JF-PROD", "PMO": "JF-PMO",
                    "BIZ": "JF-OPS", "SOFT": "JF-HR", "LAN": "JF-HR",
                }[fam_code],
                "replaced_by_skill_code": "",
                "skill_status": "启用",
                "_binary": binary, "_fam": fam_code,
            })
    return rows


# 岗位族 → 优先技能族（决定员工技能画像）
FAMILY_SKILL_POOL = {
    "JF-TECH": [("ENG", 0.30), ("BAC", 0.34), ("OPS", 0.20), ("DAT", 0.10), ("QAS", 0.06)],
    "JF-ALGO": [("DAT", 0.52), ("ENG", 0.30), ("OPS", 0.10), ("BAC", 0.08)],
    "JF-QA": [("QAS", 0.50), ("ENG", 0.30), ("OPS", 0.12), ("BAC", 0.08)],
    "JF-SEC": [("SEC", 0.55), ("OPS", 0.28), ("ENG", 0.17)],
    "JF-PROD": [("PRD", 0.52), ("DAT", 0.24), ("BIZ", 0.24)],
    "JF-DESIGN": [("PRD", 0.60), ("SOFT", 0.40)],
    "JF-OPS": [("BIZ", 0.55), ("DAT", 0.25), ("SOFT", 0.20)],
    "JF-CONTENT": [("BIZ", 0.65), ("SOFT", 0.35)],
    "JF-REVIEW": [("BIZ", 0.70), ("SOFT", 0.30)],
    "JF-SALES": [("BIZ", 0.52), ("SOFT", 0.33), ("LAN", 0.15)],
    "JF-CS": [("BIZ", 0.58), ("SOFT", 0.27), ("DAT", 0.15)],
    "JF-MKT": [("BIZ", 0.45), ("DAT", 0.30), ("SOFT", 0.25)],
    "JF-HR": [("BIZ", 0.42), ("SOFT", 0.43), ("LAN", 0.15)],
    "JF-FIN": [("BIZ", 0.55), ("DAT", 0.30), ("SOFT", 0.15)],
    "JF-LEGAL": [("BIZ", 0.60), ("SOFT", 0.40)],
    "JF-ADMIN": [("SOFT", 0.65), ("BIZ", 0.35)],
    "JF-PMO": [("PMO", 0.45), ("BIZ", 0.28), ("SOFT", 0.27)],
}

GRADE_SKILL_LEVEL = {
    "P3": 1, "P4": 2, "P5": 2, "P6": 3, "P7": 3, "P8": 4, "P9": 5,
    "M1": 3, "M2": 3, "M4": 4, "M3": 4,
}


def _level_text(n, binary=False):
    if binary:
        return "Y"
    n = max(1, min(5, n))
    return "L%d" % n


# ==================================================================
# 11. POP16 证书字典
# ==================================================================
CERT_DEFS = [
    # code, name, category, issuer, level, national, validity, years, review_months,
    # related_skill, internal, affects_qual, exclusive, status
    ("CERT_CAR_0001", "中级经济师（人力资源管理）", "职业资格", "人力资源和社会保障部",
     "中级", 1, "长期有效", 0, 0, "SK_BIZ_0906", 0, 0, "", "启用"),
    ("CERT_CAR_0002", "企业人力资源管理师二级", "职业资格", "人力资源和社会保障部",
     "中级", 1, "长期有效", 0, 0, "SK_BIZ_0906", 0, 1, "", "启用"),
    ("CERT_CAR_0003", "注册会计师（CPA）", "职业资格", "中国注册会计师协会",
     "不分级", 1, "需继续教育", 0, 12, "SK_BIZ_0905", 0, 1, "", "启用"),
    ("CERT_CAR_0004", "法律职业资格证书", "职业资格", "司法部",
     "不分级", 1, "长期有效", 0, 0, "SK_SOFT_1001", 0, 1, "", "启用"),
    ("CERT_LIC_0001", "PMP 项目管理专业人士", "执业许可", "PMI",
     "不分级", 0, "需继续教育", 3, 36, "SK_PMO_0801", 0, 1, "", "启用"),
    ("CERT_LIC_0002", "信息系统项目管理师（高级）", "执业许可", "工业和信息化部",
     "高级", 1, "长期有效", 0, 0, "SK_PMO_0802", 0, 1, "", "启用"),
    ("CERT_VND_0001", "AWS 解决方案架构师（专业级）", "厂商技术认证", "Amazon Web Services",
     "高级", 0, "固定年限", 3, 0, "SK_OPS_0403", 0, 1, "", "启用"),
    ("CERT_VND_0002", "阿里云 ACP 云计算工程师", "厂商技术认证", "阿里云",
     "中级", 0, "固定年限", 2, 0, "SK_OPS_0401", 0, 0, "", "启用"),
    ("CERT_VND_0003", "Kubernetes 管理员 CKA", "厂商技术认证", "CNCF",
     "中级", 0, "固定年限", 3, 0, "SK_OPS_0401", 0, 1, "", "启用"),
    ("CERT_VND_0004", "华为 HCIE-Cloud", "厂商技术认证", "华为技术有限公司",
     "专家级", 0, "固定年限", 3, 0, "SK_OPS_0405", 0, 1, "", "启用"),
    ("CERT_VND_0005", "腾讯云 TCP 解决方案架构师", "厂商技术认证", "腾讯云",
     "中级", 0, "固定年限", 2, 0, "SK_BAC_0101", 0, 0, "", "启用"),
    ("CERT_IND_0001", "CISSP 信息系统安全专家", "行业认证", "ISC²",
     "专家级", 0, "需继续教育", 3, 12, "SK_SEC_0601", 0, 1, "", "启用"),
    ("CERT_IND_0002", "CISP 注册信息安全专业人员", "行业认证", "中国信息安全测评中心",
     "中级", 1, "需继续教育", 3, 12, "SK_SEC_0602", 0, 1, "", "启用"),
    ("CERT_IND_0003", "六西格玛绿带", "行业认证", "中国质量协会",
     "中级", 0, "长期有效", 0, 0, "SK_QAS_0502", 0, 0, "", "启用"),
    ("CERT_IND_0004", "敏捷教练 A-CSM", "行业认证", "Scrum Alliance",
     "高级", 0, "需继续教育", 2, 24, "SK_PMO_0801", 0, 0, "", "启用"),
    ("CERT_INT_0001", "云启内部讲师认证（中级）", "内部认证", "云启科技企业大学",
     "中级", 0, "需定期复审", 0, 12, "SK_SOFT_1003", 1, 1, "", "启用"),
    ("CERT_INT_0002", "云启技术专家认证 L4", "内部认证", "云启科技技术委员会",
     "高级", 0, "需定期复审", 0, 12, "SK_BAC_0101", 1, 1, "", "启用"),
    ("CERT_INT_0003", "云启管理者认证（M1 必修）", "内部认证", "云启科技企业大学",
     "初级", 0, "长期有效", 0, 0, "SK_SOFT_1002", 1, 1, "", "启用"),
    ("CERT_INT_0004", "云启大模型应用工程师", "内部认证", "云启科技技术委员会",
     "中级", 0, "需定期复审", 0, 12, "SK_DAT_0306", 1, 1, "", "启用"),
    ("CERT_LNG_0001", "剑桥商务英语 BEC 高级", "语言能力", "剑桥大学考试委员会",
     "高级", 0, "长期有效", 0, 0, "SK_LAN_1101", 0, 0, "", "启用"),
    ("CERT_LNG_0002", "法语 DELF B2", "语言能力", "法国国际教育中心",
     "高级", 0, "长期有效", 0, 0, "SK_LAN_1102", 0, 0, "", "启用"),
    ("CERT_SEC_0001", "等保测评师", "安全资质", "中国网络安全审查技术与认证中心",
     "中级", 1, "需定期复审", 0, 24, "SK_SEC_0603", 0, 1, "", "启用"),
    ("CERT_SEC_0002", "数据出境安全评估合规官", "安全资质", "中国信息通信研究院",
     "中级", 0, "需继续教育", 2, 12, "SK_SEC_0602", 0, 1, "", "启用"),
]


def build_certificates():
    rows = []
    for (code, name, cat, issuer, level, national, validity, years, review,
         skill, internal, affects, excl, status) in CERT_DEFS:
        rows.append({
            "certificate_code": code,
            "certificate_name": name,
            "certificate_category": cat,
            "issuer": issuer,
            "cert_level": level,
            "is_national_qualification": national,
            "validity_rule": validity,
            "valid_years": years if years else "",
            "review_cycle_months": review if review else "",
            "related_skill_code": skill,
            "is_internal": internal,
            "affects_qualification": affects,
            "exclusive_certificate_code": excl,
            "certificate_status": status,
            "_valid_years": years, "_review_months": review,
        })
    return rows


# ==================================================================
# 12. POP12 课程
# ==================================================================
COURSE_DEFS = [
    # code_mid, name, category, form, hours, credit, audience, objective,
    # mandatory, scope, assess, pass_score, cert_code, families, min_grade
    ("NEW_0001", "新员工入职引导", "新员工入职", "线下授课", 8.0, 2, "全体新入职员工（入职 2 周内）",
     "能说清公司业务地图、组织架构与常用系统入口，独立完成入职首周必办事项",
     1, "全体新入职员工", "课后测验", 60, "", None, None),
    ("NEW_0002", "公司业务与产品全景", "新员工入职", "直播", 4.0, 1, "全体新入职员工",
     "能向客户用三句话说清主打产品解决什么问题、卖给谁",
     1, "全体新入职员工", "课后测验", 60, "", None, None),
    ("COMP_0001", "信息安全与数据合规基础", "合规安全", "录播自学", 2.0, 1, "全体正式员工（每年复训）",
     "识别钓鱼邮件与数据泄露风险场景，知道数据分级与上报路径",
     1, "全体正式员工", "课后测验", 80, "", None, None),
    ("COMP_0002", "反商业贿赂与廉洁从业", "合规安全", "录播自学", 1.5, 1, "全体正式员工",
     "能区分正常商务往来与利益输送，掌握礼品申报流程",
     1, "全体正式员工", "课后测验", 80, "", None, None),
    ("COMP_0003", "个人信息保护法实务", "合规安全", "线下授课", 3.0, 1, "产品、研发、法务、市场岗",
     "在需求评审阶段识别个人信息处理风险并给出最小化方案",
     0, "产品+研发+法务+市场", "结业考试", 70, "CERT_SEC_0002",
     ("JF-PROD", "JF-TECH", "JF-LEGAL", "JF-MKT", "JF-ALGO"), "P4"),
    ("CULT_0001", "文化共识工作坊", "企业文化", "工作坊", 6.0, 1, "全体管理者与新员工",
     "用真实案例讨论价值观冲突时的取舍，形成团队行为共识",
     0, "管理者+新员工", "出勤即通过", 0, "", None, None),
    ("LEAD_0001", "新任管理者 90 天", "管理领导力", "混合式", 16.0, 4, "新晋管理者（M1 首年）",
     "完成角色转换，能独立召开团队目标对齐会与一对一沟通",
     1, "M1 首年管理者", "结业考试", 70, "CERT_INT_0003",
     ("JF-TECH", "JF-PROD", "JF-SALES", "JF-CS", "JF-OPS", "JF-PMO",
      "JF-HR", "JF-FIN", "JF-MKT", "JF-QA", "JF-ALGO", "JF-SEC"), "M1"),
    ("LEAD_0002", "高绩效团队辅导", "管理领导力", "工作坊", 8.0, 3, "M1-M2 管理者",
     "能用提问而非指令推动成员解决问题，处理低绩效对话",
     0, "M1-M2 管理者", "实操评审", 75, "", None, "M1"),
    ("LEAD_0003", "绩效面谈与反馈技术", "管理领导力", "线下授课", 4.0, 2, "全部带团队的管理者",
     "按事实-影响-期待结构完成一次绩效反馈面谈",
     0, "M1 及以上", "实操评审", 70, "", None, "M1"),
    ("LEAD_0004", "战略解码与目标对齐", "管理领导力", "工作坊", 8.0, 3, "M2-M4 管理者",
     "把公司级目标拆到部门可执行的关键结果并识别依赖",
     0, "M2 及以上", "论文答辩", 75, "", None, "M2"),
    ("TECH_0001", "Go 语言进阶实战", "专业技术", "混合式", 24.0, 5, "P4-P7 服务端研发",
     "能写出并发安全、可观测的服务模块，独立处理线上内存问题",
     0, "服务端研发", "结业考试", 70, "", ("JF-TECH", "JF-SRE"), "P4"),
    ("TECH_0002", "分布式系统设计模式", "专业技术", "线下授课", 16.0, 4, "P5-P8 架构与资深研发",
     "针对一致性、幂等、限流场景给出可落地的方案选型",
     0, "资深研发与架构", "结业考试", 70, "CERT_INT_0002",
     ("JF-TECH", "JF-ALGO", "JF-QA"), "P5"),
    ("TECH_0003", "Kubernetes 生产实践", "专业技术", "混合式", 20.0, 4, "P4-P7 运维与后端",
     "独立完成工作负载编排、资源配额与滚动发布配置",
     0, "运维与后端", "实操评审", 70, "CERT_VND_0003",
     ("JF-TECH", "JF-SRE", "JF-SEC"), "P4"),
    ("TECH_0004", "大模型应用开发工作坊", "专业技术", "工作坊", 12.0, 3, "P5-P8 研发与算法",
     "完成一个带检索增强与评测的问答应用原型并能量化效果",
     0, "研发与算法", "实操评审", 75, "CERT_INT_0004",
     ("JF-TECH", "JF-ALGO", "JF-PROD"), "P5"),
    ("TECH_0005", "RAG 系统设计与调优", "专业技术", "直播", 8.0, 2, "P6-P9 算法与架构",
     "针对召回率与延迟瓶颈给出切分、混合检索与重排的调优方案",
     0, "算法与架构", "结业考试", 75, "", ("JF-ALGO", "JF-TECH"), "P6"),
    ("TECH_0006", "数据仓库分层建模", "专业技术", "线下授课", 12.0, 3, "P4-P7 数据研发",
     "独立设计 DWD/DWS 分层并控制指标口径一致性",
     0, "数据研发", "结业考试", 70, "", ("JF-ALGO", "JF-TECH"), "P4"),
    ("TECH_0007", "前端性能优化实战", "专业技术", "直播", 8.0, 2, "P4-P7 前端研发",
     "用真实用户指标定位瓶颈并落地可验证的优化措施",
     0, "前端研发", "实操评审", 70, "", ("JF-TECH", "JF-DESIGN"), "P4"),
    ("TECH_0008", "混沌工程实战", "专业技术", "工作坊", 8.0, 2, "P5-P8 SRE 与后端",
     "设计一次故障注入实验，验证并修正系统的韧性假设",
     0, "SRE 与后端", "实操评审", 70, "", ("JF-SRE", "JF-TECH", "JF-QA"), "P5"),
    ("TECH_0009", "云成本优化实践", "专业技术", "直播", 4.0, 1, "P5-P8 运维与研发负责人",
     "识别闲置资源与计费错配，产出可执行的降本清单",
     0, "运维与研发负责人", "课后测验", 60, "", ("JF-TECH", "JF-SRE"), "P5"),
    ("PROD_0001", "需求分析与 PRD 写作", "产品业务", "线下授课", 8.0, 2, "P4-P7 产品与业务分析",
     "写出边界清晰、验收标准可测的 PRD，减少开发返工",
     0, "产品与业务分析", "实操评审", 70, "", ("JF-PROD", "JF-OPS", "JF-DESIGN"), "P4"),
    ("PROD_0002", "数据驱动的产品决策", "产品业务", "混合式", 8.0, 2, "P5-P8 产品与运营",
     "设计一次 A/B 实验并正确判读结论，避免常见统计陷阱",
     0, "产品与运营", "结业考试", 70, "", ("JF-PROD", "JF-OPS", "JF-MKT"), "P5"),
    ("PROD_0003", "SaaS 商业化与定价", "产品业务", "工作坊", 6.0, 2, "P7 以上产品与销售管理",
     "完成一版定价与打包方案，测算对续约与增购的影响",
     0, "产品与销售管理", "案例分析", 70, "", ("JF-PROD", "JF-SALES"), "P7"),
    ("SALE_0001", "大客户销售方法论", "客户与销售", "混合式", 16.0, 4, "P4-P8 销售与售前",
     "独立完成客户决策链地图与季度攻单计划",
     0, "销售与售前", "实操评审", 70, "", ("JF-SALES", "JF-CS"), "P4"),
    ("SALE_0002", "解决方案式销售", "客户与销售", "线下授课", 8.0, 2, "P4-P7 售前与销售",
     "把产品能力翻译成客户业务收益，完成一次方案汇报",
     0, "售前与销售", "实操评审", 70, "", ("JF-SALES", "JF-CS", "JF-PROD"), "P4"),
    ("SALE_0003", "客户成功运营体系", "客户与销售", "直播", 6.0, 2, "P4-P7 客户成功",
     "搭建客户健康度模型并设计续约预警与干预动作",
     0, "客户成功", "结业考试", 70, "", ("JF-CS", "JF-SALES"), "P4"),
    ("GEN_0001", "结构化思考与表达", "通用职场", "线下授课", 6.0, 2, "全体 P4-P7",
     "用结论先行的结构在 5 分钟内讲清一个复杂问题",
     0, "全体正式员工", "出勤即通过", 0, "", None, "P4"),
    ("GEN_0002", "高效会议与协作", "通用职场", "直播", 3.0, 1, "全体正式员工",
     "能设计有明确产出与责任人的会议，减少无效会议时长",
     0, "全体正式员工", "出勤即通过", 0, "", None, None),
    ("GEN_0003", "商务写作与文档规范", "通用职场", "录播自学", 3.0, 1, "全体正式员工",
     "按规范产出评审文档与对外方案，减少来回澄清",
     0, "全体正式员工", "课后测验", 60, "", None, None),
    ("REV_0001", "内容审核标准与质检", "产品业务", "线下授课", 8.0, 2, "审核岗新人（P3-P5）",
     "掌握审核口径分级、误判申诉处理与质检抽样方法",
     1, "内容审核岗", "结业考试", 75, "", ("JF-REVIEW",), "P3"),
    ("REV_0002", "审核队列效率与质量平衡", "产品业务", "工作坊", 4.0, 1, "审核组长与质检",
     "用抽检数据定位效率瓶颈，设计不牺牲质量的提速方案",
     0, "审核组长", "案例分析", 70, "", ("JF-REVIEW",), "P5"),
    ("INTL_0001", "海外市场合规与本地化", "产品业务", "直播", 4.0, 1, "国际化与海外销售",
     "识别目标市场的准入、数据与税务红线，规划本地化清单",
     0, "国际化与海外销售", "结业考试", 70, "", ("JF-OPS", "JF-SALES", "JF-LEGAL"), "P5"),
    ("FIN_0001", "非财务人员的财务思维", "通用职场", "线下授课", 6.0, 2, "P5 以上非财务岗",
     "读懂三张报表的关键科目，能算清一个项目的投入产出",
     0, "P5 以上非财务岗", "课后测验", 60, "", None, "P5"),
]


def build_courses(owner_node):
    """课程主数据：全部挂在企业大学（培训发展部）名下，成本中心随主办组织走。"""
    owner_org_id = owner_node["org_id"]
    owner_cc = owner_node.get("cost_center_code", "")
    owner_le = owner_node.get("legal_entity_code", "LE-BJ-001")
    rows = []
    cat_seq = {}
    for (mid, name, cat, form, hours, credit, audience, objective, mandatory,
         scope, assess, pass_score, cert, families, min_grade) in COURSE_DEFS:
        fam_key = mid.split("_")[0]
        cat_seq[fam_key] = cat_seq.get(fam_key, 0) + 1
        version = "v%d.%d" % (2 if mid in ("TECH_0001", "LEAD_0001", "COMP_0001") else 1,
                              cat_seq[fam_key] % 3)
        # 字典的考核方式只有 6 个值，"案例分析"不是其中之一——
        # 案例研讨在系统里落成"实操评审"（评委按案例打分），这里显式归一，
        # 免得下游按枚举筛选时这门课整段消失。
        assess = "实操评审" if assess == "案例分析" else assess
        outline = ["课程导入与目标对齐", "核心方法与案例拆解", "分组练习与点评", "落地计划与答疑"]
        rows.append({
            "course_code": "CRS_%s_%04d" % (fam_key, cat_seq[fam_key]),
            "course_name": name,
            "course_version": version,
            "course_category": cat,
            "course_form": form,
            "standard_hours": hours,
            "credit": credit,
            "target_audience": audience,
            "course_objective": objective,
            "is_mandatory": mandatory,
            "mandatory_scope": scope if mandatory else "",
            "assess_method": assess,
            "pass_score": pass_score if assess not in ("无考核", "出勤即通过") else "",
            "certificate_code": cert,
            "owner_org_id": owner_org_id,
            "course_status": "已上架",
            "publish_date": date(2025, 3, 1) if mid.startswith(("NEW", "COMP", "CULT"))
            else date(2025, 6, 1),
            "course_intro": ('{"outline":["%s"],"duration_min":%d,'
                             '"lecturer_requirement":"具备 3 年以上相关实战经验并通过内部讲师认证"}'
                             % ('","'.join(outline), int(hours * 60))),
            "_mid": mid, "_families": families, "_min_grade": min_grade,
            "_form": form, "_hours": hours, "_assess": assess,
            "_pass": pass_score, "_cert": cert, "_mandatory": mandatory,
            "_cc": owner_cc, "_entity": owner_le,
        })
    return rows


# ==================================================================
# 13. POP21 讲师
# ==================================================================
EXTERNAL_TRAINERS = [
    ("陈立行", "外部签约讲师", "组织能力与管理者培养", 2500, 18000),
    ("周敏华", "外部签约讲师", "分布式架构与高并发系统设计", 3200, 24000),
    ("李承宇", "外部培训机构讲师", "大模型应用与 RAG 工程落地", 3600, 26000),
    ("吴晓桐", "外部签约讲师", "大客户销售与商务谈判", 2800, 20000),
    ("郑国维", "外部培训机构讲师", "信息安全与数据合规审计", 3000, 22000),
    ("孙可欣", "外部签约讲师", "结构化表达与商务写作", 1800, 13000),
    ("何嘉树", "外部培训机构讲师", "Kubernetes 与云原生运维", 2600, 19000),
    ("林一诺", "外部签约讲师", "数据分析与实验设计", 2400, 17000),
    ("客户嘉宾-张总", "客户嘉宾讲师", "大型企业数字化转实战分享", 0, 0),
]

INTERNAL_EXPERTISE = {
    "JF-TECH": "服务端架构与服务治理",
    "JF-ALGO": "算法工程与大模型应用",
    "JF-QA": "质量体系与自动化测试",
    "JF-SEC": "安全攻防与数据合规",
    "JF-PROD": "产品方法论与需求管理",
    "JF-DESIGN": "体验设计与设计系统",
    "JF-SALES": "大客户经营与方案销售",
    "JF-CS": "客户成功与续约运营",
    "JF-HR": "人才发展与组织建设",
    "JF-FIN": "财务分析与经营预算",
    "JF-LEGAL": "合同风险与合规审查",
    "JF-PMO": "项目交付与风险管理",
    "JF-OPS": "业务运营与数据分析",
    "JF-MKT": "品牌营销与增长投放",
    "JF-ADMIN": "行政统筹与活动组织",
    "JF-REVIEW": "审核标准与质检体系",
}


def build_trainers(employees, rng, emp_by_id):
    """讲师：内部兼职为主（业务骨干兼课），外部签约补充稀缺主题。"""
    rows, seq = [], 0
    cands = [e for e in employees
             if e["emp_status"] in ("在职", "试用")
             and e["grade_code"] in ("P6", "P7", "P8", "P9", "M2", "M3", "M4", "M1")
             and e["hire_date"] <= C.REF_DATE - timedelta(days=400)]
    rng.shuffle(cands)
    n_internal = min(38, len(cands))
    for e in cands[:n_internal]:
        seq += 1
        fam = e["_position"].get("job_family_code") if e.get("_position") else ""
        expertise = INTERNAL_EXPERTISE.get(fam, "业务实践与团队管理")
        if e["grade_code"] in ("P8", "P9"):
            level, rate = "高级讲师", 1200
        elif e["grade_code"] in ("M3", "M4"):
            level, rate = "资深讲师", 1500
        elif e["grade_code"] in ("P7", "M2"):
            level, rate = "中级讲师", 900
        else:
            level, rate = "初级讲师", 600
        rows.append({
            "trainer_id": "TRN_%05d" % seq,
            "trainer_type": "内部兼职讲师",
            "emp_id": e["emp_id"],
            "trainer_name": e["emp_name"],
            "organization": e["_org"].get("org_name", ""),
            "cert_level": level,
            "cert_date": max(e["hire_date"] + timedelta(days=400),
                             date(2024, 3, 1)) if rng.random() < 0.8 else "",
            "expertise": expertise,
            "total_sessions": 0,
            "total_hours": 0.0,
            "hourly_rate": rate,
            "daily_rate": rate * 6,
            "currency": "CNY",
            "avg_score": "",
            "last_teach_date": "",
            "trainer_status": "启用" if rng.random() < 0.93 else "暂停",
            "_internal": True,
        })
    for (name, ttype, expertise, hourly, daily) in EXTERNAL_TRAINERS:
        seq += 1
        rows.append({
            "trainer_id": "TRN_%05d" % seq,
            "trainer_type": ttype,
            "emp_id": "",
            "trainer_name": name,
            "organization": ("客户方" if "客户嘉宾" in name
                             else name[:2] + "管理咨询有限公司"),
            "cert_level": "资深讲师" if daily >= 22000 else "高级讲师",
            "cert_date": date(2023, rng.randint(1, 12), rng.randint(1, 28))
            if ttype != "客户嘉宾讲师" else "",
            "expertise": expertise,
            "total_sessions": 0,
            "total_hours": 0.0,
            "hourly_rate": hourly,
            "daily_rate": daily,
            "currency": "CNY",
            "avg_score": "",
            "last_teach_date": "",
            "trainer_status": "启用",
            "_internal": False,
        })
    return rows


# ==================================================================
# 14. POP13 班次 / POP14 报名 / POP15 考试 / POP22 成本
# ==================================================================
def build_sessions(courses, trainers, employees, rng):
    """开班：每门课 1~3 期，分布在 2026-01~10，必修课按季度重复开。"""
    rows, seq_by_ym = [], {}
    internal_tr = [t for t in trainers if t["_internal"]]
    external_tr = [t for t in trainers if not t["_internal"]]

    course_trainer = {}
    for c in courses:
        cat = c["course_category"]
        if cat in ("专业技术", "产品业务"):
            pool = internal_tr or trainers
        elif cat in ("合规安全", "客户与销售"):
            pool = external_tr or trainers
        else:
            pool = internal_tr or trainers
        course_trainer[c["course_code"]] = rng.choice(pool)

    for c in courses:
        cat = c["course_category"]
        if c["_mandatory"] and cat in ("新员工入职", "合规安全"):
            n_sess = rng.choice([3, 3, 4])
        elif c["_mandatory"]:
            n_sess = 2
        else:
            n_sess = rng.choice([1, 1, 2, 2, 3])
        # 开班日期避开 1 月上旬与 10 月下旬（假期），且不早于课程上架
        for k in range(n_sess):
            month = rng.choice([2, 3, 4, 5, 6, 7, 8, 9]) if n_sess > 1 else rng.choice(
                [3, 4, 5, 6, 7, 8, 9])
            if cat == "新员工入职":
                month = rng.choice([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
            day = rng.randint(3, 24)
            start = date(C.FY_YEAR, month, day)
            while start.weekday() >= 5:
                start += timedelta(days=1)
            hours = c["_hours"]
            if c["_form"] in ("线下授课", "工作坊") and hours > 8:
                end = start + timedelta(days=int(hours // 8) - 1)
                while end.weekday() >= 5:
                    end += timedelta(days=1)
            else:
                end = start
            capacity = rng.choice([20, 25, 30, 30, 40, 50, 60, 80])
            if cat == "新员工入职":
                capacity = rng.choice([40, 50, 60, 80])
            mode = {"线下授课": "线下集中", "直播": "线上直播", "录播自学": "线上录播",
                    "混合式": "混合式", "工作坊": "线下集中",
                    "在岗带教": "在岗实践", "外部公开课": "线下集中"}[c["_form"]]
            tr = course_trainer[c["course_code"]]
            trainer_id = "" if mode == "线上录播" else tr["trainer_id"]
            co = ""
            if mode in ("线下集中", "混合式") and rng.random() < 0.18:
                others = [t for t in trainers if t["trainer_id"] != trainer_id]
                if others:
                    co = rng.choice(others)["trainer_id"]
            venue = ""
            if mode in ("线下集中", "混合式"):
                venue = rng.choice(["BJ-WANGJING-A301", "BJ-WANGJING-B208",
                                    "SH-ZHANGJIANG-1F-HALL", "CD-TIANFU-502",
                                    "HZ-FUTURE-301", "SZ-BAY-1201"])

            status = "已结班" if end < date(2026, 9, 15) else K.pick(
                rng, [("已结班", 0.66), ("进行中", 0.10), ("报名截止", 0.08),
                      ("报名中", 0.09), ("已取消", 0.04), ("已延期", 0.03)])
            cancel_reason = ""
            if status == "已取消":
                cancel_reason = rng.choice(["讲师档期冲突，顺延至下季度",
                                            "报名人数不足开班下限",
                                            "场地临时不可用"])
            elif status == "已延期":
                cancel_reason = "与季度业务高峰冲突，顺延两周"

            ym = "%04d-%02d" % (start.year, start.month)
            seq_by_ym[ym] = seq_by_ym.get(ym, 0) + 1
            budget = round(hours * (tr["hourly_rate"] or 600)
                           * (1.6 if tr["_internal"] else 2.2), 2)
            if mode == "线上录播":
                budget = round(hours * 300.0, 2)
            rows.append({
                "session_id": "SES_%s_%05d" % (ym.replace("-", ""), seq_by_ym[ym]),
                "course_code": c["course_code"],
                "session_name": "%s·%d 年 %d 月第 %d 期" % (
                    c["course_name"], C.FY_YEAR, month, k + 1),
                "start_date": start,
                "end_date": end,
                "delivery_mode": mode,
                "trainer_id": trainer_id,
                "co_trainer_id": co,
                "planned_capacity": capacity,
                "enrolled_count": 0,
                "attended_count": 0,
                "venue_code": venue,
                "total_budget": budget,
                "actual_cost": 0,
                "currency": "CNY",
                "enroll_start_time": _ts(start - timedelta(days=21), 9 * 60),
                "enroll_deadline": _ts(start - timedelta(days=rng.choice([3, 5, 7])), 18 * 60),
                "session_status": status,
                "is_in_annual_plan": 1 if c["_mandatory"] or rng.random() < 0.55 else 0,
                "cancel_reason": cancel_reason,
                "_course": c, "_start": start, "_end": end, "_hours": hours,
                "_capacity": capacity, "_status": status, "_mode": mode,
                "_trainer": tr,
            })
    return rows


def _in_scope(e, course):
    fams = course["_families"]
    if fams is not None:
        fam = e["_position"].get("job_family_code") if e.get("_position") else ""
        if fam not in fams:
            return False
    mg = course["_min_grade"]
    if mg:
        order = ["P3", "P4", "P5", "P6", "P7", "P8", "P9", "M1", "M2", "M3", "M4"]
        try:
            if order.index(e["grade_code"]) < order.index(mg):
                return False
        except ValueError:
            return False
    return True


def build_enrolls(sessions, employees, rng):
    """报名与出勤：必修自动纳入，选修自主报名；有退课、缺勤、未通过。"""
    rows = []
    emp_by_id = {e["emp_id"]: e for e in employees}
    active = [e for e in employees if e["emp_status"] in ("在职", "试用")]
    for s in sessions:
        if s["_status"] in ("已取消",):
            continue
        c = s["_course"]
        cap = s["_capacity"]
        pool = [e for e in active if _in_scope(e, c)]
        if c["_mandatory"] and c["course_category"] == "新员工入职":
            # 入职 30 天内的人必须参加，其余名额放开报名
            fresh = [e for e in pool
                     if s["_start"] - timedelta(days=30) <= e["hire_date"] <= s["_start"]]
            picked = fresh[:cap]
            rest = [e for e in pool if e not in picked]
            rng.shuffle(rest)
            picked += rest[:max(0, cap - len(picked) - rng.randint(5, 20))]
        elif c["_mandatory"]:
            cand = [e for e in pool if e["hire_date"] <= s["_start"]]
            rng.shuffle(cand)
            picked = cand[:min(len(cand), int(cap * rng.uniform(0.55, 0.85)))]
        else:
            cand = [e for e in pool if e["hire_date"] <= s["_start"] - timedelta(days=5)]
            rng.shuffle(cand)
            take = int(cap * rng.uniform(0.5, 0.95))
            picked = cand[:min(len(cand), take)]
        if not picked:
            continue
        enrolled = len(picked)
        attended = 0
        for e in picked:
            eid = e["emp_id"]
            src = ("必修自动纳入" if c["_mandatory"] and rng.random() < 0.7
                   else K.pick(rng, [("员工自主报名", 0.55), ("主管指派", 0.29),
                                     ("HR 批量导入", 0.16)]))
            admit = K.pick(rng, [("已录取", 0.93), ("候补", 0.04),
                                 ("已拒绝", 0.02), ("已取消", 0.01)])
            if admit != "已录取":
                rows.append({
                    "enroll_id": _hid("EN", s["session_id"], eid),
                    "emp_id": eid,
                    "org_id": e["org_id"],
                    "session_id": s["session_id"],
                    "enroll_time": _ts(s["_start"] - timedelta(days=rng.randint(4, 20)),
                                       10 * 60 + rng.randint(0, 480)),
                    "enroll_source": src,
                    "is_mandatory": c["_mandatory"],
                    "admit_status": admit,
                    "checkin_time": "",
                    "checkout_time": "",
                    "actual_hours": 0.0,
                    "attendance_rate": 0.0,
                    "complete_status": "已退课" if admit == "已取消" else "未开始",
                    "exam_score": "",
                    "is_certified": 0,
                    "drop_reason": K.pick(rng, [("工作冲突", 0.5), ("个人原因", 0.2),
                                                ("课程不匹配", 0.2), ("重复报名", 0.1)]),
                    "satisfaction_score": "",
                    "cost_allocated": 0.0,
                    "_session": s, "_emp": e, "_attended": False,
                })
                continue

            # 出勤：请假/出差冲突或缺勤
            absent = rng.random() < 0.055
            if not absent:
                attended += 1
            rate = 0.0 if absent else rng.choice([100.0, 100.0, 100.0, 95.0, 90.0, 80.0, 70.0])
            actual_h = round(s["_hours"] * rate / 100.0, 2) if not absent else 0.0
            if s["_start"] > date(2026, 9, 20):
                complete = "学习中" if not absent else "未开始"
            elif absent:
                complete = K.pick(rng, [("缺勤淘汰", 0.55), ("未通过", 0.45)])
            else:
                complete = "已结业" if rate >= 80 or c["_assess"] == "出勤即通过" else "未通过"
            if complete == "已结业" and c["_assess"] not in ("无考核", "出勤即通过") \
                    and rng.random() < 0.06:
                complete = "未通过"

            has_exam = c["_assess"] in ("课后测验", "结业考试", "实操评审", "论文答辩")
            score = ""
            if has_exam and complete in ("已结业", "未通过") and not absent:
                if complete == "已结业":
                    score = round(min(100.0, c["_pass"] + abs(rng.gauss(0, 9))), 1)
                else:
                    score = round(max(20.0, c["_pass"] - 1 - abs(rng.gauss(0, 7))), 1)
            rows.append({
                "enroll_id": _hid("EN", s["session_id"], eid),
                "emp_id": eid,
                "org_id": e["org_id"],
                "session_id": s["session_id"],
                "enroll_time": _ts(s["_start"] - timedelta(days=rng.randint(3, 20)),
                                   10 * 60 + rng.randint(0, 480)),
                "enroll_source": src,
                "is_mandatory": c["_mandatory"],
                "admit_status": "已录取",
                "checkin_time": _ts(s["_start"], 9 * 60 + rng.randint(-12, 26))
                if not absent else "",
                "checkout_time": _ts(s["_end"], 17 * 60 + rng.randint(0, 70))
                if not absent else "",
                "actual_hours": actual_h,
                "attendance_rate": rate,
                "complete_status": complete,
                "exam_score": score,
                "is_certified": 1 if (complete == "已结业" and c["_cert"]
                                      and score != "" and score >= c["_pass"]) else 0,
                "drop_reason": "",
                "satisfaction_score": (round(min(5.0, max(3.0, rng.gauss(4.35, 0.42))), 1)
                                       if not absent and s["_start"] <= C.REF_DATE
                                       and rng.random() < 0.72 else ""),
                "cost_allocated": 0.0,
                "_session": s, "_emp": e, "_attended": not absent,
            })
        s["enrolled_count"] = enrolled
        s["attended_count"] = attended
    return rows


def build_exams(enrolls, rng):
    """考试记录：结业考/认证考/补考，含缺考与作弊，整体通过率控在 85%-95%。"""
    rows = []
    seq_by_ym = {}
    for en in enrolls:
        s = en["_session"]
        c = s["_course"]
        if c["_assess"] not in ("课后测验", "结业考试", "实操评审", "论文答辩"):
            continue
        if en["admit_status"] != "已录取":
            continue
        if en["complete_status"] not in ("已结业", "未通过", "缺勤淘汰"):
            continue
        e = en["_emp"]
        etype = {"课后测验": "课后测验", "结业考试": "结业考试",
                 "实操评审": "实操考核", "论文答辩": "结业考试"}[c["_assess"]]
        d = s["_end"]
        if d > C.REF_DATE:
            continue
        pass_score = float(c["_pass"])
        absent = 1 if en["complete_status"] == "缺勤淘汰" else 0
        cheating = 0
        if en["complete_status"] == "未通过" and rng.random() < 0.012:
            cheating = 1
        # 结业测验有 4% 的课后小测缺考（补做），不影响结业
        if etype == "课后测验" and not absent and rng.random() < 0.03:
            absent = 1

        attempts = []
        score = en["exam_score"]
        if absent:
            attempts.append((1, "", 1, 0))
        else:
            if isinstance(score, float) and score >= pass_score:
                attempts.append((1, score, 0, 1))
            else:
                first = (score if isinstance(score, float)
                         else round(max(30.0, pass_score - 6 - abs(rng.gauss(0, 8))), 1))
                attempts.append((1, first, 0, 0))
                # 补考：70% 通过（整体最终通过率落在 85%-95%）
                if rng.random() < 0.72:
                    attempts.append((2, round(min(100.0, pass_score + abs(rng.gauss(0, 6))), 1),
                                     0, 1))
                else:
                    attempts.append((2, round(max(25.0, pass_score - 2 - abs(rng.gauss(0, 6))), 1),
                                     0, 0))
        for (attempt, sc, is_absent, passed) in attempts:
            ex_d = d + timedelta(days=7 * (attempt - 1))
            if ex_d > C.REF_DATE:
                continue
            ym = "%04d-%02d" % (ex_d.year, ex_d.month)
            seq_by_ym[ym] = seq_by_ym.get(ym, 0) + 1
            cert_no = ""
            issue = expire = ""
            if passed and c["_cert"]:
                if c["_cert"].startswith("CERT_INT"):
                    cert_no = "YQ-%s-%05d" % (_ymd(ex_d)[:6], seq_by_ym[ym])
                else:
                    cert_no = ""
                issue = ex_d
            rows.append({
                "exam_record_id": "EXR_%s_%06d" % (ym.replace("-", ""), seq_by_ym[ym]),
                "emp_id": e["emp_id"],
                "session_id": s["session_id"],
                "exam_type": ("补考" if attempt > 1 else etype),
                "exam_date": ex_d,
                "attempt_no": attempt,
                "score": sc,
                "pass_score": pass_score,
                "is_passed": passed,
                "is_absent": is_absent,
                "certificate_code": c["_cert"] if (passed and c["_cert"]) else "",
                "certificate_no": cert_no,
                "issue_date": issue,
                "expire_date": (ex_d + timedelta(days=365 * 2)
                                if issue and c["_cert"].startswith("CERT_VND") else ""),
                "proctor_mode": ("外部机构" if c["_cert"] and c["_cert"].startswith(
                    ("CERT_VND", "CERT_IND", "CERT_LNG")) else
                    ("线上防作弊监考" if s["_mode"] == "线上直播" else "现场监考")),
                "is_cheating": cheating,
                "review_status": ("复核改判" if cheating and rng.random() < 0.4
                                  else ("复核中" if rng.random() < 0.02 else "无需复核")),
                "_passed": passed, "_attempt": attempt,
            })
    return rows


def build_training_costs(sessions, enrolls, trainers, rng):
    """培训成本：按班次发生，讲师课酬/场地/物料/差旅/平台，分摊到人。"""
    rows = []
    seq_by_ym = {}
    tr_by_id = {t["trainer_id"]: t for t in trainers}
    enroll_by_session = {}
    for en in enrolls:
        if en["admit_status"] == "已录取":
            enroll_by_session.setdefault(en["session_id"], []).append(en)

    for s in sessions:
        if s["_status"] == "已取消":
            continue
        c = s["_course"]
        hours = s["_hours"]
        n_att = max(1, s["attended_count"])
        mode = s["_mode"]
        cost_items = []
        tr = s["_trainer"]
        rate = tr["hourly_rate"] or 600
        # 讲师课酬：内部讲师按内部课酬标准，外部按合同价
        cost_items.append(("讲师课酬", round(hours * rate * (1.0 if tr["_internal"] else 1.0), 2),
                           0.06, "", "按学时占比"))
        # 场地费按园区档位取（北京/上海贵、成都/杭州便宜），不是统一价
        if mode in ("线下集中", "混合式"):
            venue_fee = {"BJ-WANGJING": 4800, "SH-ZHANGJIANG": 6200, "CD-TIANFU": 2600,
                         "HZ-FUTURE": 2200, "SZ-BAY": 5200}.get(
                s["venue_code"].rsplit("-", 1)[0] if s["venue_code"] else "", 3000)
            cost_items.append(("场地租赁", float(venue_fee), 0.09, "VND-VENUE-01", "按学时占比"))
            cost_items.append(("教材与物料", round(n_att * rng.uniform(28, 65), 2), 0.13,
                               "VND-PRINT-02", "按参训人数均摊"))
            cost_items.append(("餐饮住宿", round(n_att * rng.uniform(60, 180), 2), 0.06,
                               "VND-CATER-03", "按参训人数均摊"))
            if (s["_end"] - s["_start"]).days > 0:
                cost_items.append(("差旅交通", round(n_att * rng.uniform(180, 620), 2),
                                   0.09, "VND-TRAVEL-04", "按参训人数均摊"))
        elif mode == "线上直播":
            cost_items.append(("平台与工具订阅", round(hours * 320.0, 2), 0.06,
                               "VND-SAAS-05", "按学时占比"))
        elif mode == "线上录播":
            cost_items.append(("平台与工具订阅", round(hours * 180.0 + 2600, 2), 0.06,
                               "VND-SAAS-05", "不分摊"))
        if not tr["_internal"]:
            cost_items.append(("外部培训费", round(hours * rate * 0.35, 2), 0.06,
                               "VND-EXT-06", "按学时占比"))
        if c["_cert"]:
            cost_items.append(("认证考试费", round(n_att * rng.uniform(280, 1500), 2), 0.06,
                               "-", "按参训人数均摊"))

        total = 0.0
        for (ctype, amount, tax_rate, vendor, alloc) in cost_items:
            if amount <= 0:
                continue
            amount = round(amount, 2)
            total += amount
            cost_date = s["_start"] + timedelta(days=rng.choice([0, 0, 0, 3, 7]))
            if cost_date > C.REF_DATE:
                cost_date = C.REF_DATE
            ym = "%04d-%02d" % (cost_date.year, cost_date.month)
            seq_by_ym[ym] = seq_by_ym.get(ym, 0) + 1
            settle = K.pick(rng, [("已付款", 0.72), ("已挂账", 0.18),
                                  ("待结算", 0.07), ("已冲销", 0.02), ("争议中", 0.01)])
            rows.append({
                "training_cost_id": "TC_%s_%06d" % (ym.replace("-", ""), seq_by_ym[ym]),
                "session_id": s["session_id"],
                "course_code": s["course_code"],
                "cost_type": ctype,
                "cost_date": cost_date,
                "cost_amount": amount,
                "tax_amount": round(amount * tax_rate, 2),
                "currency": "CNY",
                "cost_center_code": c.get("_cc", ""),
                "legal_entity_code": c.get("_entity", "LE-BJ-001"),
                "vendor_code": vendor,
                "settle_status": settle,
                "alloc_method": alloc,
                "participant_count": n_att if alloc == "按参训人数均摊" else "",
                "invoice_no": (("FP%04d%02d%06d" % (cost_date.year, cost_date.month,
                                                     rng.randint(1, 999999)))
                               if settle in ("已付款", "已挂账") and vendor else ""),
            })
        s["actual_cost"] = round(total, 2)
        # 成本分摊到人
        if n_att:
            per = round(total / n_att, 2)
            for en in enroll_by_session.get(s["session_id"], []):
                en["cost_allocated"] = per
    return rows


# ==================================================================
# 15. POP17 员工证书 / POP19 技能快照 / POP20 技能评估
# ==================================================================
CERT_HOLD_RATE = {
    "CERT_CAR_0001": 0.06, "CERT_CAR_0002": 0.03, "CERT_CAR_0003": 0.02,
    "CERT_CAR_0004": 0.02, "CERT_LIC_0001": 0.11, "CERT_LIC_0002": 0.04,
    "CERT_VND_0001": 0.03, "CERT_VND_0002": 0.07, "CERT_VND_0003": 0.05,
    "CERT_VND_0004": 0.012, "CERT_VND_0005": 0.04, "CERT_IND_0001": 0.012,
    "CERT_IND_0002": 0.02, "CERT_IND_0003": 0.03, "CERT_IND_0004": 0.02,
    "CERT_INT_0001": 0.03, "CERT_INT_0002": 0.02, "CERT_INT_0003": 0.05,
    "CERT_INT_0004": 0.03, "CERT_LNG_0001": 0.08, "CERT_LNG_0002": 0.015,
    "CERT_SEC_0001": 0.008, "CERT_SEC_0002": 0.012,
}

CERT_SCOPE_FAMILY = {
    "CERT_CAR_0001": ("JF-HR", "JF-ADMIN"),
    "CERT_CAR_0002": ("JF-HR",),
    "CERT_CAR_0003": ("JF-FIN",),
    "CERT_CAR_0004": ("JF-LEGAL",),
    "CERT_LIC_0001": ("JF-PMO", "JF-TECH", "JF-PROD", "JF-OPS"),
    "CERT_LIC_0002": ("JF-PMO", "JF-TECH"),
    "CERT_VND_0001": ("JF-TECH", "JF-SRE"),
    "CERT_VND_0002": ("JF-TECH", "JF-SRE"),
    "CERT_VND_0003": ("JF-TECH", "JF-SRE", "JF-SEC"),
    "CERT_VND_0004": ("JF-TECH", "JF-SRE"),
    "CERT_VND_0005": ("JF-TECH", "JF-PROD"),
    "CERT_IND_0001": ("JF-SEC",),
    "CERT_IND_0002": ("JF-SEC", "JF-TECH"),
    "CERT_IND_0003": ("JF-QA", "JF-TECH"),
    "CERT_IND_0004": ("JF-PMO", "JF-HR"),
    "CERT_INT_0001": ("JF-HR", "JF-TECH", "JF-PROD", "JF-SALES", "JF-OPS", "JF-FIN"),
    "CERT_INT_0002": ("JF-TECH", "JF-ALGO"),
    "CERT_INT_0003": ("JF-TECH", "JF-PROD", "JF-SALES", "JF-CS", "JF-OPS", "JF-HR"),
    "CERT_INT_0004": ("JF-ALGO", "JF-TECH"),
    "CERT_LNG_0001": ("JF-SALES", "JF-OPS", "JF-MKT", "JF-HR", "JF-PROD"),
    "CERT_LNG_0002": ("JF-OPS", "JF-SALES"),
    "CERT_SEC_0001": ("JF-SEC",),
    "CERT_SEC_0002": ("JF-LEGAL", "JF-SEC", "JF-TECH"),
}


def build_employee_certificates(employees, certs, exam_rows, rng, emp_by_id):
    """员工证书：一部分来自培训结业（与 POP15 同源），一部分入职前已持有。"""
    rows = []
    cert_by_code = {c["certificate_code"]: c for c in certs}
    seen = {}
    # ① 从考试通过记录反推证书（保证 POP15 通过 ↔ POP17 持证对得上）
    for ex in exam_rows:
        if not ex["_passed"] or not ex["certificate_code"]:
            continue
        e = emp_by_id.get(ex["emp_id"])
        if not e:
            continue
        code = ex["certificate_code"]
        c = cert_by_code[code]
        key = (ex["emp_id"], code)
        if key in seen:
            continue
        seen[key] = 1
        issue = ex["issue_date"]
        expire = ""
        if c["_valid_years"]:
            expire = issue + timedelta(days=365 * int(c["_valid_years"]))
        rows.append({
            "emp_certificate_id": _hid("EMP", ex["emp_id"], code, ex["certificate_no"] or issue),
            "emp_id": ex["emp_id"],
            "certificate_code": code,
            "certificate_no": ex["certificate_no"] or ("EXT-%s-%05d" % (
                _ymd(issue)[:6], rng.randint(1, 99999))),
            "issue_date": issue,
            "expire_date": expire,
            "score_or_level": str(ex["score"]) if ex["score"] != "" else c["cert_level"],
            "verify_status": K.pick(rng, [("核验通过", 0.82), ("待发证机构回复", 0.10),
                                          ("未核验", 0.06), ("官网不可查", 0.02)]),
            "verify_time": min(C.REF_DATE, issue + timedelta(days=rng.randint(5, 45))),
            "attachment_url": "https://oss.yunqi-tech.com/hr/cert/%s/%s.jpg" % (
                ex["emp_id"], code),
            "is_for_bidding": 1 if (c["affects_qualification"] and rng.random() < 0.35) else 0,
            "service_period_bind": 1 if (not c["is_internal"] and rng.random() < 0.30) else 0,
            "service_end_date": "",
            "renew_status": ("待续期" if expire and expire <= date(2027, 6, 30)
                             else ("无需续期" if not expire else "无需续期")),
            "obtain_mode": K.pick(rng, [("外部机构代考", 0.30), ("自学考试", 0.34),
                                        ("公司委培", 0.24), ("内部认证考核", 0.12)]),
            "_code": code,
        })

    # ② 入职前已持有 / 存量证书
    active = [e for e in employees if e["emp_status"] in ("在职", "试用")]
    for code, rate in CERT_HOLD_RATE.items():
        c = cert_by_code[code]
        fams = CERT_SCOPE_FAMILY.get(code)
        pool = [e for e in active
                if not fams or (e["_position"].get("job_family_code")
                                if e.get("_position") else "") in fams]
        if not pool:
            continue
        n = int(len(pool) * rate * rng.uniform(0.7, 1.3))
        for e in rng.sample(pool, min(n, len(pool))):
            key = (e["emp_id"], code)
            if key in seen:
                continue
            seen[key] = 1
            if rng.random() < 0.55:
                issue = e["hire_date"] - timedelta(days=rng.randint(30, 1500))
                issue = max(issue, C.FOUNDED)
            else:
                issue = K.rand_date(rng, max(e["hire_date"], date(2024, 1, 1)), C.REF_DATE)
            expire = ""
            if c["_valid_years"]:
                expire = issue + timedelta(days=365 * int(c["_valid_years"]))
            elif c["validity_rule"] == "需继续教育":
                expire = issue + timedelta(days=365 * 3)
            rows.append({
                "emp_certificate_id": _hid("EMP", e["emp_id"], code, "HOLD"),
                "emp_id": e["emp_id"],
                "certificate_code": code,
                "certificate_no": "EXT-%s-%05d" % (_ymd(issue)[:6], rng.randint(1, 99999)),
                "issue_date": issue,
                "expire_date": expire,
                "score_or_level": c["cert_level"] if rng.random() < 0.6
                else str(rng.randint(68, 96)),
                "verify_status": K.pick(rng, [("核验通过", 0.78), ("未核验", 0.12),
                                              ("待发证机构回复", 0.07),
                                              ("官网不可查", 0.03)]),
                "verify_time": min(C.REF_DATE, issue + timedelta(days=rng.randint(3, 60)))
                if rng.random() < 0.8 else "",
                "attachment_url": "https://oss.yunqi-tech.com/hr/cert/%s/%s.jpg" % (
                    e["emp_id"], code),
                "is_for_bidding": 1 if (c["affects_qualification"] and rng.random() < 0.4) else 0,
                "service_period_bind": 1 if (not c["is_internal"] and rng.random() < 0.35) else 0,
                "service_end_date": "",
                "renew_status": ("已过期未续" if expire and expire < C.REF_DATE
                                 else ("待续期" if expire and expire <= date(2027, 6, 30)
                                       else "无需续期")),
                "obtain_mode": K.pick(rng, [("入职前已持有", 0.52), ("自学考试", 0.26),
                                            ("公司委培", 0.16), ("内部认证考核", 0.06)]),
                "_code": code,
            })
    return rows


def build_skill_snapshots(employees, skills, members, timesheets, rng):
    """技能快照：H1 末与 Q3 末两次盘点，等级随工龄与岗位缓慢成长。"""
    skills_by_fam = {}
    for s in skills:
        skills_by_fam.setdefault(s["_fam"], []).append(s)

    # 从项目成员与工时反推"最近使用日期""参与项目数"，让技能表和项目域对得上
    proj_count = {}
    for m in members:
        proj_count[m["emp_id"]] = proj_count.get(m["emp_id"], 0) + 1
    last_use = {}
    for t in timesheets:
        eid = t["emp_id"]
        if t["work_date"] > last_use.get(eid, date(2000, 1, 1)):
            last_use[eid] = t["work_date"]

    snap_dates = [date(2026, 6, 30), date(2026, 9, 30)]
    rows = []
    active = [e for e in employees if e["emp_status"] in ("在职", "试用")]
    for e in active:
        fig = e["_position"].get("job_family_code") if e.get("_position") else "JF-OPS"
        pool = FAMILY_SKILL_POOL.get(fig, FAMILY_SKILL_POOL["JF-OPS"])
        base = GRADE_SKILL_LEVEL.get(e["grade_code"], 2)
        n_skill = max(3, min(6, base + rng.choice([-1, 0, 0, 1, 2])))
        picked, used_codes = [], set()
        for _ in range(n_skill * 2):
            if len(picked) >= n_skill:
                break
            fam = K.pick(rng, pool)
            cands = [s for s in skills_by_fam.get(fam, []) if s["skill_code"] not in used_codes]
            if not cands:
                continue
            s = rng.choice(cands)
            used_codes.add(s["skill_code"])
            picked.append(s)
        if not picked:
            continue

        # 技能成长：9 月快照里约 22% 有 1 项能力提升
        growth = {}
        for s in picked:
            if rng.random() < 0.22:
                growth[s["skill_code"]] = 1
        for snapshot in snap_dates:
            if snapshot < e["hire_date"] + timedelta(days=45):
                continue
            for s in picked:
                lv = base
                if (s["is_core_skill"] and rng.random() < 0.55) or rng.random() < 0.25:
                    lv += 1
                if snapshot == snap_dates[1] and growth.get(s["skill_code"]):
                    lv += 1
                lv = max(1, min(5, lv))
                self_lv = lv
                mgr_lv = lv + (1 if rng.random() < 0.14 else 0) \
                    - (1 if rng.random() < 0.10 else 0)
                mgr_lv = max(1, min(5, mgr_lv))
                basis = K.pick(rng, [("上级评定", 0.42), ("自评", 0.16), ("技能评估", 0.20),
                                     ("项目表现", 0.12), ("证书认定", 0.06),
                                     ("默认无", 0.04)])
                certified = ""
                if basis in ("技能评估", "证书认定", "项目表现"):
                    certified = _level_text(min(self_lv, mgr_lv), s["_binary"])
                binary = s["_binary"]
                rows.append({
                    "emp_skill_id": _hid("ES", e["emp_id"], s["skill_code"], snapshot),
                    "emp_id": e["emp_id"],
                    "skill_code": s["skill_code"],
                    "data_date": snapshot,
                    "self_level": _level_text(self_lv, binary),
                    "manager_level": _level_text(mgr_lv, binary),
                    "certified_level": certified,
                    "certify_basis": basis,
                    "last_used_date": last_use.get(e["emp_id"], ""),
                    "project_count": min(9, proj_count.get(e["emp_id"], 0)),
                    "can_teach": 1 if (self_lv >= 4 and rng.random() < 0.55) else 0,
                    "skill_source": K.pick(rng, [("工作实践", 0.44), ("在职培训", 0.20),
                                                 ("项目历练", 0.18), ("自主学习", 0.10),
                                                 ("学历教育", 0.05), ("外部认证", 0.03)]),
                    "development_willingness": K.pick(
                        rng, [("希望深耕", 0.52), ("维持现状", 0.33),
                              ("希望转向其他技能", 0.12), ("不愿继续使用", 0.03)]),
                    "skill_expire_date": (snapshot + timedelta(days=int(
                        s["half_life_months"]) * 2) if s["is_hard_skill"] and rng.random() < 0.4
                        else ""),
                    "_level": certified or _level_text(mgr_lv, binary),
                    "_snapshot": snapshot, "_skill": s,
                })
    return rows


ASSESS_SCENARIOS = [("年度技能盘点", 0.62), ("晋升评审", 0.14), ("转岗评估", 0.08),
                    ("项目复盘", 0.07), ("培训结业", 0.06), ("专项认证", 0.03)]

ASSESS_COMMENTS = [
    "能独立完成模块级任务，边界条件考虑较完整",
    "对底层机制理解到位，能给出两种以上实现方案",
    "工程规范执行好，代码可读性与测试覆盖都在团队前列",
    "方案表达清晰，取舍有数据支撑，能推动跨团队落地",
    "复杂场景下仍需指导，建议先在受控范围多练",
]

DEV_ADVICES = [
    "建议补齐分布式一致性实践，参与一次跨团队方案评审",
    "下季度承担一个子模块的端到端设计，积累架构决策经验",
    "在团队内做一次技术分享，把经验沉淀成可复用文档",
    "建议参与客户现场支持，补强业务理解与沟通",
    "安排一次带新人的机会，锻炼辅导与拆解能力",
]


def build_skill_assessments(snapshots, employees, rng, emp_by_id):
    """技能评估：只对部分技能做正式评估（盘点/晋升/转岗场景触发）。"""
    rows = []
    seq_by_ym = {}
    by_emp = {}
    # 极少数员工 direct_manager_id 与 hrbp_emp_id 都为空（历史遗留），
    # 而 POP20 的 assessor_id 是必填项——退到同组织负责人，再退到第一个在职员工，
    # 保证评估人字段不会出现空值。
    leader_by_org = {}
    for x in employees:
        if x.get("_is_leader"):
            leader_by_org.setdefault(x["org_id"], x["emp_id"])
    fallback_assessor = employees[0]["emp_id"] if employees else ""
    for sp in snapshots:
        by_emp.setdefault(sp["emp_id"], []).append(sp)

    for e in employees:
        if e["emp_status"] not in ("在职", "试用"):
            continue
        items = by_emp.get(e["emp_id"])
        if not items:
            continue
        # 每人 0~2 项技能有正式评估记录，年度盘点月（9 月）集中
        n = K.pick(rng, [(0, 0.42), (1, 0.40), (2, 0.15), (3, 0.03)])
        if n <= 0:
            continue
        picks = rng.sample(items, min(n, len(items)))
        for sp in picks:
            scenario = K.pick(rng, ASSESS_SCENARIOS)
            if scenario == "年度技能盘点":
                ad = date(2026, 9, rng.randint(8, 28))
            else:
                ad = K.rand_date(rng, max(e["hire_date"], C.FY_START),
                                 C.REF_DATE - timedelta(days=3))
            if ad > C.REF_DATE:
                ad = C.REF_DATE
            lv_now = sp["_level"]
            lv_num = int(lv_now[-1]) if lv_now and lv_now[-1].isdigit() else 3
            before = "无" if rng.random() < 0.16 else _level_text(max(1, lv_num - 1))
            after = _level_text(lv_num)
            score = round(min(100.0, max(45.0,
                                         rng.gauss(72 + (lv_num - 3) * 7, 9))), 1)
            conclusion = ("超出预期" if score >= 88 else
                          ("达标" if score >= 68 else
                           ("需复评" if score < 62 else "未达标")))
            if conclusion == "未达标":
                after = _level_text(max(1, lv_num - 1))
            ym = "%04d-%02d" % (ad.year, ad.month)
            seq_by_ym[ym] = seq_by_ym.get(ym, 0) + 1
            rows.append({
                "skill_assess_id": "SKA_%s_%06d" % (ym.replace("-", ""), seq_by_ym[ym]),
                "emp_id": e["emp_id"],
                "skill_code": sp["skill_code"],
                "assess_date": ad,
                "assess_scenario": scenario,
                "assess_method": K.pick(rng, [("实操任务", 0.28), ("代码评审", 0.22),
                                              ("案例分析", 0.16), ("答辩评审", 0.12),
                                              ("机考", 0.10), ("主管观察", 0.08),
                                              ("360 反馈", 0.04)]),
                "level_before": before,
                "level_after": after,
                "assess_score": score,
                "assess_conclusion": conclusion,
                "assessor_id": (_approver(e) or leader_by_org.get(e["org_id"], "")
                                or fallback_assessor),
                "assess_comment": rng.choice(ASSESS_COMMENTS),
                "development_advice": rng.choice(DEV_ADVICES),
                "affects_level": 1 if before != after else 0,
            })
    return rows


# ==================================================================
# 16. 装配入口
# ==================================================================
def _training_owner_node(nodes):
    """企业大学挂在 HR 体系下的"培训发展部"；找不到就退回 HR 二级组织。"""
    cands = [n for n in nodes if n["func_tag"] == "hr" and "培训" in n["org_name"]]
    if not cands:
        cands = [n for n in nodes if n["func_tag"] == "hr" and n["org_level"] <= 3]
    if not cands:
        cands = [n for n in nodes if n["func_tag"] == "hr"]
    return sorted(cands, key=lambda n: n["org_level"])[0]


def _backfill_trainer_stats(trainers, sessions):
    """讲师累计场次/学时/评分由开班记录回算，不单独维护。"""
    stat = {}
    for s in sessions:
        if s["_status"] in ("已取消", "计划中", "已延期"):
            continue
        for tid in (s.get("trainer_id", ""), s.get("co_trainer_id", "")):
            if not tid:
                continue
            d = stat.setdefault(tid, {"n": 0, "h": 0.0, "last": None})
            d["n"] += 1
            d["h"] += float(s["_hours"])
            if d["last"] is None or s["_end"] > d["last"]:
                d["last"] = s["_end"]
    for t in trainers:
        d = stat.get(t["trainer_id"])
        if not d:
            continue
        t["total_sessions"] = d["n"]
        t["total_hours"] = round(d["h"], 1)
        t["last_teach_date"] = d["last"] or ""
        # 满意度与授课量弱相关：讲得多的老讲师评分更稳，波动更小
        t["avg_score"] = round(min(4.95, max(3.6, 4.28 + d["n"] * 0.012
                                            + (0.10 if d["n"] > 6 else -0.05))), 2)


def register_attendance(tables, ctx):
    """人力运营域总装配：POP01-POP22。"""
    rng = ctx["rng"]
    nodes = ctx["nodes"]
    employees = ctx["employees"]              # 仅在职/试用，离职人员不产生考勤
    emp_by_id = {e["emp_id"]: e for e in employees}

    # ---- 考勤基础配置 ----
    shifts = build_shifts()
    shift_by_code = {s["shift_code"]: s for s in shifts}
    groups = build_attendance_groups(nodes)
    group_of = {e["emp_id"]: pick_group(e, groups) for e in employees}
    leave_types = build_leave_types()

    # ---- 考勤人群与单据 ----
    # 工时填报人必须是考勤人群的子集，否则「工时 ÷ 出勤」这条分析链断掉
    ts_emps = {t["emp_id"] for t in (ctx.get("timesheets") or [])
               if t.get("emp_id")}
    pop = pick_attendance_population(employees, rng, must_include=ts_emps)
    punch_set = pick_punch_cohort(pop, rng)
    leave_rows, leave_map, leave_month_agg = build_leave_requests(pop, rng)
    trip_rows, trip_map = build_trips(pop, rng)
    ot_rows, ot_map, ot_grant = build_overtime(pop, group_of, leave_map, trip_map, rng)
    quota_rows = build_leave_quota(pop, leave_month_agg, ot_grant, rng)
    sched_rows, sched_index = build_schedules(pop, group_of, punch_set,
                                              shift_by_code, rng)
    daily_rows, punch_rows, exc_rows = build_daily_and_punches(
        pop, group_of, shift_by_code, leave_map, trip_map, ot_map,
        sched_index, punch_set, rng)

    # ---- 培训与人才发展 ----
    owner = _training_owner_node(nodes)
    courses = build_courses(owner)
    trainers = build_trainers(employees, rng, emp_by_id)
    sessions = build_sessions(courses, trainers, employees, rng)
    enrolls = build_enrolls(sessions, employees, rng)
    exams = build_exams(enrolls, rng)
    costs = build_training_costs(sessions, enrolls, trainers, rng)
    _backfill_trainer_stats(trainers, sessions)

    # ---- 证书与技能 ----
    certs = build_certificates()
    emp_certs = build_employee_certificates(employees, certs, exams, rng, emp_by_id)
    skills = build_skills()
    snapshots = build_skill_snapshots(employees, skills,
                                      ctx.get("members", []),
                                      ctx.get("timesheets", []), rng)
    assessments = build_skill_assessments(snapshots, employees, rng, emp_by_id)

    # ---- 登记 22 张表 ----
    R.put(tables, "POP01", shifts)
    R.put(tables, "POP02", groups)
    R.put(tables, "POP03", sched_rows)
    R.put(tables, "POP04", punch_rows)
    R.put(tables, "POP05", daily_rows)
    R.put(tables, "POP06", ot_rows)
    R.put(tables, "POP07", leave_types)
    R.put(tables, "POP08", leave_rows)
    R.put(tables, "POP09", quota_rows)
    R.put(tables, "POP10", trip_rows)
    R.put(tables, "POP11", exc_rows)
    R.put(tables, "POP12", courses)
    R.put(tables, "POP13", sessions)
    R.put(tables, "POP14", enrolls)
    R.put(tables, "POP15", exams)
    R.put(tables, "POP16", certs)
    R.put(tables, "POP17", emp_certs)
    R.put(tables, "POP18", skills)
    R.put(tables, "POP19", snapshots)
    R.put(tables, "POP20", assessments)
    R.put(tables, "POP21", trainers)
    R.put(tables, "POP22", costs)

    # ---- 回写 ctx：后面的域要读考勤/培训结论 ----
    ctx["attendance"] = daily_rows
    ctx["attendance_population"] = [e["emp_id"] for e in pop]
    ctx["overtime"] = ot_rows
    ctx["leave_requests"] = leave_rows
    ctx["training_sessions"] = sessions
    ctx["training_enrolls"] = enrolls
    ctx["courses"] = courses
    ctx["certificates"] = certs
    ctx["employee_certificates"] = emp_certs
    ctx["skills"] = skills

    return {
        "population": len(pop),
        "punch_cohort": len(punch_set),
        "rows": {code: len(tables[code]["rows"])
                 for code in ("POP%02d" % i for i in range(1, 23))},
    }
