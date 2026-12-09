# -*- coding: utf-8 -*-
"""产品域：产品线 / 产品 / 模块 / 功能点 / 版本 / 埋点事件与属性 / 指标口径 /
需求单 / 发布单 / 埋点明细 / 功能使用汇总 / AB 实验 / 产品收支月度汇总。

真实感从哪来（不是随机填数）：

1. 产品有"年龄"。公司 2021-06-18 成立，所以最早上线的产品是 2021-09，
   晚成立的国际化产品 2024 年才上线；版本数量、需求数量、发布数量都随
   产品年龄递增，不会出现"上线当月就发 30 个版本"。
2. 版本号是语义化的且严格递增。同一产品同一端的版本号按 1.0.0 → 1.1.0 →
   1.1.1 → 2.0.0 演进：大版本每年 1~2 次，功能版本 1~3 个月一次，
   PATCH 跟着缺陷走；version_seq 与发布时间同向，不能倒挂。
3. 埋点事件按"业务域词库 + 通用事件"组合，一个事件在 iOS/Android 各登记
   一行（字典粒度是 事件 × 上报端），服务端事件只走 srv/openapi。
4. 使用日志里的 user 是**外部用户**（C 端消费者、B 端客户员工），
   绝不是本公司员工——这是同一个数据集里最容易穿帮的地方。
5. AB 实验的 p 值与结论必须自洽：p < alpha 才叫显著，区间不能跨 0；
   SRM 异常的实验直接判"实验无效"，不能又给个显著正向。
6. 功能渗透率不是独立随机数，而是"功能 UV ÷ 产品 DAU"，DAU 有周末
   回落和月度趋势，所以渗透率天然带波动。

时间范围：2021-06-18 ~ 2026-10-31（REF_DATE）。计划类字段可略超基准日。
"""
import json
import random
import zlib
from datetime import date, datetime, timedelta

import config as C
import common as K
import registry as R

# ======================================================================
# 词库
# ======================================================================

# 产品线：(编码, 名称, 级别, 父编码, 商业模式, 计费主体, 战略定位)
PRODUCT_LINES = [
    ("PLC01", "消费业务", 1, None, "混合模式", "ToC", "核心现金牛"),
    ("PLC02", "企业服务SaaS", 1, None, "订阅制", "ToB", "战略增长"),
    ("PLC03", "平台技术", 1, None, "内部支撑", "内部结算", "生态卡位"),
    ("PLC04", "商业化", 1, None, "交易抽佣", "ToB", "核心现金牛"),
    ("PLC05", "国际化", 1, None, "混合模式", "ToBToC", "战略增长"),
    ("PLC0101", "社区内容", 2, "PLC01", "广告变现", "ToC", "核心现金牛"),
    ("PLC0201", "协同与销售云", 2, "PLC02", "订阅制", "ToB", "战略增长"),
    ("PLC0202", "数据智能", 2, "PLC02", "订阅制", "ToB", "战略增长"),
]

# 产品：(产品线, 缩写, 名称, 简称, slug, 产品类型, 产品形态, 覆盖端, 上线年月,
#        词库kind, 目标用户, 目标市场, 商业化状态, 是否核心)
PRODUCT_SPECS = [
    ("PLC0101", "SQ", "云启社区", "社区", "community", "内容社区", "多端全形态",
     "iOS,Android,Web,H5,微信小程序", (2021, 9), "community", "个人消费者", "中国大陆", "已商业化", 1),
    ("PLC01", "SH", "云启生活", "生活", "life", "交易电商", "App+小程序",
     "iOS,Android,微信小程序", (2021, 11), "life", "个人消费者", "中国大陆", "已商业化", 1),
    ("PLC01", "HY", "云启会员", "会员", "member", "工具类", "App+小程序",
     "iOS,Android,微信小程序", (2022, 3), "member", "个人消费者", "中国大陆", "已商业化", 0),
    ("PLC0201", "CRM", "云启 CRM", "CRM", "crm", "企业SaaS", "多端全形态",
     "Web,PC客户端,微信小程序", (2021, 10), "sales", "中小企业", "中国大陆", "已商业化", 1),
    ("PLC0201", "CS", "云启智能客服", "客服", "cs", "企业SaaS", "多端全形态",
     "Web,PC客户端,H5", (2022, 1), "service", "大型企业", "中国大陆", "已商业化", 1),
    ("PLC0201", "DOC", "云启协作", "协作", "docs", "企业SaaS", "多端全形态",
     "Web,PC客户端,iOS,Android", (2021, 12), "collab", "中小企业", "中国大陆", "已商业化", 1),
    ("PLC0201", "LC", "云启低代码", "低代码", "lowcode", "企业SaaS", "纯Web",
     "Web,H5", (2022, 8), "lowcode", "大型企业", "中国大陆", "已商业化", 0),
    ("PLC0202", "DS", "Yunqi DataSuite", "DataSuite", "datasuite", "企业SaaS", "多端全形态",
     "Web,PC客户端", (2022, 5), "analytics", "大型企业", "中国大陆", "已商业化", 1),
    ("PLC0202", "ASSET", "云启数据资产平台", "数据资产", "asset", "企业SaaS", "纯Web",
     "Web", (2023, 6), "analytics", "大型企业", "中国大陆", "试商业化", 0),
    ("PLC02", "OPEN", "云启开放平台", "开放平台", "open", "开放平台", "仅API服务",
     "开放API,服务端", (2022, 2), "openapi", "开发者", "中国大陆", "已商业化", 0),
    ("PLC03", "IM", "云启消息中台", "消息中台", "im", "开放平台", "仅API服务",
     "服务端,开放API", (2022, 6), "messaging", "内部员工", "中国大陆", "已商业化", 0),
    ("PLC03", "REC", "云启推荐引擎", "推荐", "rec", "搜索推荐", "仅API服务",
     "服务端,开放API", (2023, 3), "algo", "内部员工", "中国大陆", "已商业化", 0),
    ("PLC03", "LLM", "云启大模型平台", "大模型", "llm", "企业SaaS", "纯Web",
     "Web,开放API", (2024, 4), "algo", "开发者", "中国大陆", "试商业化", 0),
    ("PLC04", "ADS", "云启广告投放平台", "广告", "ads", "工具类", "多端全形态",
     "Web,PC客户端,服务端", (2022, 9), "ads", "中小企业", "中国大陆", "已商业化", 1),
    ("PLC04", "MKT", "云启营销云", "营销云", "mkt", "企业SaaS", "多端全形态",
     "Web,H5,微信小程序", (2023, 1), "sales", "大型企业", "中国大陆", "已商业化", 0),
    ("PLC04", "GA", "云启增长分析", "增长分析", "growth", "企业SaaS", "纯Web",
     "Web,H5", (2023, 8), "analytics", "中小企业", "中国大陆", "已商业化", 0),
    ("PLC05", "CONN", "Yunqi Connect", "Connect", "connect", "社交", "多端全形态",
     "iOS,Android,Web", (2024, 2), "community", "个人消费者", "东南亚", "试商业化", 0),
    ("PLC05", "PAY", "Yunqi Pay", "Pay", "pay", "金融科技", "App+Web",
     "iOS,Android,Web", (2024, 7), "pay", "个人消费者", "港澳台", "试商业化", 0),
]

# 模块：前 3 个是一级模块，第 4 个挂第 1 个下面，第 5 个挂第 2 个下面。
# 这样 module_full_path 才有「首页/推荐流」这种真实路径，而不是一层平铺。
MODULES = {
    "community": [("home_feed", "首页信息流"), ("topic_center", "话题中心"),
                  ("creator_center", "创作者中心"), ("feed_recommend", "推荐流"),
                  ("topic_detail", "话题详情页")],
    "life": [("merchant", "商家与门店"), ("order_center", "交易订单"),
             ("promo", "营销活动"), ("order_settle", "订单结算"),
             ("merchant_apply", "商家入驻")],
    "member": [("member_center", "会员中心"), ("benefit_center", "权益中心"),
               ("growth_task", "成长任务"), ("point_mall", "积分商城"),
               ("benefit_rule", "权益发放规则")],
    "sales": [("lead_pool", "线索池"), ("deal_pipeline", "商机漏斗"),
              ("contract_center", "合同中心"), ("quote_sheet", "报价单"),
              ("pipeline_stage", "商机阶段配置")],
    "service": [("ticket_center", "工单中心"), ("chat_workspace", "在线会话"),
                ("knowledge_base", "知识库"), ("quality_check", "服务质检"),
                ("bot_flow", "机器人流程")],
    "collab": [("doc_space", "文档空间"), ("sheet_engine", "表格引擎"),
               ("comment_thread", "评论与讨论"), ("space_permission", "空间权限"),
               ("doc_history", "文档版本")],
    "lowcode": [("form_designer", "表单设计器"), ("flow_engine", "流程引擎"),
                ("page_builder", "页面搭建"), ("data_connector", "数据连接器"),
                ("publish_center", "发布中心")],
    "analytics": [("dashboard_center", "看板中心"), ("dataset_view", "数据集视图"),
                  ("metric_center", "指标中心"), ("alert_center", "告警中心"),
                  ("share_portal", "分享门户")],
    "openapi": [("app_console", "应用控制台"), ("api_gateway", "开放网关"),
                ("quota_center", "配额中心"), ("audit_log", "调用审计"),
                ("sandbox_env", "沙箱环境")],
    "messaging": [("topic_manage", "主题管理"), ("push_engine", "推送引擎"),
                  ("channel_gateway", "通道网关"), ("delivery_monitor", "投递监控"),
                  ("dlq_center", "死信处理")],
    "algo": [("model_center", "模型中心"), ("feature_store", "特征平台"),
             ("train_pipeline", "训练流水线"), ("online_serving", "在线服务"),
             ("effect_monitor", "效果监控")],
    "ads": [("campaign_console", "投放控制台"), ("audience_center", "人群中心"),
            ("creative_lab", "创意工坊"), ("bid_strategy", "出价策略"),
            ("ad_report", "投放报表")],
    "pay": [("account_center", "账户中心"), ("trade_clearing", "交易清算"),
            ("fx_quote", "汇率报价"), ("kyc_review", "实名与合规"),
            ("dispute_center", "争议处理")],
}

# 功能点名词：(英文, 中文)
NOUNS = {
    "community": [("post", "帖子"), ("feed", "信息流"), ("topic", "话题"),
                  ("creator", "创作者"), ("comment", "评论"), ("follow", "关注关系"),
                  ("collection", "收藏夹"), ("report", "内容举报")],
    "life": [("store", "门店"), ("order", "订单"), ("coupon", "优惠券"),
             ("cart", "购物车"), ("review", "评价"), ("delivery", "配送"),
             ("refund", "退款单"), ("search", "搜索")],
    "member": [("level", "会员等级"), ("benefit", "权益"), ("point", "积分"),
               ("coupon", "权益券"), ("task", "成长任务"), ("renewal", "续费"),
               ("invoice", "开票"), ("rights", "会员特权")],
    "sales": [("lead", "线索"), ("deal", "商机"), ("account", "客户"),
              ("contact", "联系人"), ("contract", "合同"), ("pipeline", "销售漏斗"),
              ("quote", "报价单"), ("activity", "跟进记录")],
    "service": [("ticket", "工单"), ("session", "会话"), ("knowledge", "知识库"),
                ("agent", "坐席"), ("satisfaction", "满意度"), ("transfer", "转人工"),
                ("bot_reply", "机器人话术"), ("sla", "服务时效")],
    "collab": [("doc", "文档"), ("sheet", "表格"), ("space", "空间"),
               ("comment", "评论"), ("template", "模板"), ("permission", "协作权限"),
               ("version", "版本历史"), ("notification", "消息通知")],
    "lowcode": [("form", "表单"), ("flow", "流程"), ("page", "页面"),
                ("datasource", "数据源"), ("component", "组件"), ("rule", "业务规则"),
                ("publish", "发布包"), ("role", "权限角色")],
    "analytics": [("dashboard", "看板"), ("dataset", "数据集"), ("chart", "图表"),
                  ("report", "报表"), ("alert", "告警规则"), ("metric", "指标"),
                  ("share", "分享链接"), ("export", "导出任务")],
    "openapi": [("app", "应用"), ("scope", "授权范围"), ("webhook", "回调"),
                ("ratelimit", "调用配额"), ("sandbox", "沙箱环境"),
                ("audit", "调用审计"), ("key", "密钥"), ("doc", "接口文档")],
    "messaging": [("topic", "消息主题"), ("template", "消息模板"), ("push", "推送任务"),
                  ("channel", "通道"), ("delivery", "投递记录"),
                  ("quarantine", "死信队列"), ("quota", "流量配额"),
                  ("monitor", "通道监控")],
    "algo": [("model", "模型"), ("feature", "特征"), ("sample", "样本"),
             ("evaluation", "效果评估"), ("service", "在线服务"),
             ("pipeline", "训练流水线"), ("experiment", "算法实验"),
             ("monitor", "效果监控")],
    "ads": [("campaign", "广告计划"), ("creative", "创意"), ("audience", "人群包"),
            ("bid", "出价策略"), ("report", "投放报表"), ("budget", "预算"),
            ("landing", "落地页"), ("track", "转化追踪")],
    "pay": [("account", "跨境账户"), ("transfer", "转账"), ("settle", "结算"),
            ("fx", "汇率"), ("kyc", "实名认证"), ("invoice", "账单"),
            ("limit", "限额"), ("dispute", "争议")],
}

# 功能动作：(英文, 中文后缀)
ACTIONS = [
    ("import", "批量导入"), ("export", "导出"), ("field_config", "字段配置"),
    ("filter", "组合筛选"), ("assign", "分配规则"), ("reminder", "自动提醒"),
    ("dashboard", "可视化看板"), ("permission", "权限控制"), ("template", "模板管理"),
    ("history", "变更历史"), ("sync", "多端同步"), ("bulk", "批量操作"),
]

# 业务事件：(英文, 中文, 事件类型, 事件分类)
EVENT_LIB = {
    "sales": [
        ("lead_created", "新建线索", "业务动作", "核心转化"),
        ("lead_imported", "批量导入线索", "业务动作", "核心转化"),
        ("deal_stage_changed", "商机阶段推进", "业务动作", "核心转化"),
        ("deal_viewed", "查看商机详情", "页面浏览", "浏览互动"),
        ("quote_sent", "发送报价单", "业务动作", "交易支付"),
        ("contract_signed", "合同签署完成", "业务动作", "交易支付"),
        ("activity_logged", "记录跟进", "表单提交", "浏览互动"),
        ("pipeline_filtered", "漏斗组合筛选", "元素点击", "浏览互动"),
        ("list_exported", "导出列表", "元素点击", "设置管理"),
    ],
    "service": [
        ("ticket_created", "创建工单", "业务动作", "核心转化"),
        ("ticket_resolved", "工单解决", "业务动作", "核心转化"),
        ("chat_started", "发起人工会话", "业务动作", "核心转化"),
        ("bot_reply_clicked", "点击机器人答案", "元素点击", "浏览互动"),
        ("transfer_to_agent", "转人工", "业务动作", "核心转化"),
        ("knowledge_searched", "知识库检索", "表单提交", "搜索发现"),
        ("satisfaction_rated", "提交满意度评价", "表单提交", "浏览互动"),
        ("sla_breached", "服务超时", "异常错误", "风控安全"),
        ("ticket_exported", "导出工单", "元素点击", "设置管理"),
    ],
    "collab": [
        ("doc_created", "新建文档", "业务动作", "核心转化"),
        ("doc_edited", "编辑文档", "业务动作", "核心转化"),
        ("doc_shared", "分享文档", "业务动作", "社交分享"),
        ("comment_added", "发表评论", "业务动作", "社交分享"),
        ("template_applied", "套用模板", "元素点击", "浏览互动"),
        ("permission_changed", "调整权限", "业务动作", "账号权限"),
        ("doc_exported", "导出文档", "元素点击", "设置管理"),
        ("sync_conflict", "多端同步冲突", "异常错误", "风控安全"),
        ("search_no_result", "搜索无结果", "异常错误", "搜索发现"),
    ],
    "lowcode": [
        ("form_published", "发布表单", "业务动作", "核心转化"),
        ("flow_created", "新建流程", "业务动作", "核心转化"),
        ("page_previewed", "预览页面", "页面浏览", "浏览互动"),
        ("datasource_tested", "测试数据源", "业务动作", "账号权限"),
        ("component_dragged", "拖拽组件", "元素点击", "浏览互动"),
        ("publish_failed", "发布失败", "异常错误", "风控安全"),
        ("role_configured", "配置权限角色", "业务动作", "账号权限"),
        ("form_submitted", "表单填报提交", "表单提交", "核心转化"),
        ("schema_exported", "导出表单结构", "元素点击", "设置管理"),
    ],
    "analytics": [
        ("dashboard_viewed", "查看看板", "页面浏览", "浏览互动"),
        ("dashboard_created", "新建看板", "业务动作", "核心转化"),
        ("chart_drilled", "图表下钻", "元素点击", "浏览互动"),
        ("dataset_queried", "查询数据集", "业务动作", "浏览互动"),
        ("alert_rule_created", "创建告警规则", "业务动作", "核心转化"),
        ("report_exported", "导出报表", "元素点击", "设置管理"),
        ("share_link_created", "生成分享链接", "业务动作", "社交分享"),
        ("query_timeout", "查询超时", "异常错误", "风控安全"),
        ("metric_searched", "检索指标", "表单提交", "搜索发现"),
    ],
    "openapi": [
        ("app_created", "创建应用", "业务动作", "核心转化"),
        ("scope_granted", "授权范围变更", "业务动作", "账号权限"),
        ("api_called", "接口调用", "接口调用", "核心转化"),
        ("quota_exceeded", "配额超限", "异常错误", "风控安全"),
        ("webhook_retried", "回调重试", "接口调用", "通知触达"),
        ("sandbox_used", "沙箱调试", "业务动作", "浏览互动"),
        ("key_rotated", "密钥轮换", "业务动作", "账号权限"),
        ("api_doc_viewed", "查看接口文档", "页面浏览", "浏览互动"),
        ("rate_limited", "触发限流", "异常错误", "风控安全"),
    ],
    "messaging": [
        ("message_sent", "消息发送", "业务动作", "通知触达"),
        ("push_task_created", "创建推送任务", "业务动作", "核心转化"),
        ("channel_failed", "通道失败", "异常错误", "风控安全"),
        ("delivery_confirmed", "投递成功回执", "接口调用", "通知触达"),
        ("template_updated", "更新消息模板", "业务动作", "设置管理"),
        ("quota_warning", "配额预警", "异常错误", "风控安全"),
        ("dlq_replayed", "死信重投", "业务动作", "通知触达"),
        ("topic_created", "新建主题", "业务动作", "核心转化"),
        ("monitor_viewed", "查看通道监控", "页面浏览", "浏览互动"),
    ],
    "algo": [
        ("model_trained", "模型训练完成", "业务动作", "核心转化"),
        ("model_deployed", "模型上线", "业务动作", "核心转化"),
        ("feature_backfilled", "特征回填", "业务动作", "浏览互动"),
        ("effect_evaluated", "效果评估", "业务动作", "浏览互动"),
        ("serving_timeout", "在线服务超时", "性能指标", "风控安全"),
        ("sample_uploaded", "样本上传", "表单提交", "核心转化"),
        ("pipeline_failed", "训练流水线失败", "异常错误", "风控安全"),
        ("experiment_started", "算法实验开启", "业务动作", "核心转化"),
        ("algo_monitor_viewed", "查看效果监控", "页面浏览", "浏览互动"),
    ],
    "ads": [
        ("campaign_created", "创建广告计划", "业务动作", "核心转化"),
        ("campaign_paused", "暂停广告计划", "业务动作", "核心转化"),
        ("bid_adjusted", "调整出价", "业务动作", "交易支付"),
        ("audience_uploaded", "上传人群包", "表单提交", "核心转化"),
        ("creative_approved", "创意过审", "业务动作", "浏览互动"),
        ("creative_rejected", "创意被拒", "异常错误", "风控安全"),
        ("report_viewed", "查看投放报表", "页面浏览", "浏览互动"),
        ("budget_changed", "调整预算", "业务动作", "交易支付"),
        ("track_installed", "转化回传", "接口调用", "核心转化"),
    ],
    "community": [
        ("post_created", "发布内容", "业务动作", "核心转化"),
        ("post_viewed", "浏览内容", "页面浏览", "内容消费"),
        ("comment_created", "发表评论", "业务动作", "社交分享"),
        ("like_clicked", "点赞", "元素点击", "社交分享"),
        ("follow_clicked", "关注作者", "元素点击", "社交分享"),
        ("share_clicked", "分享内容", "元素点击", "社交分享"),
        ("content_reported", "举报内容", "业务动作", "风控安全"),
        ("creator_apply", "申请创作者认证", "业务动作", "核心转化"),
        ("content_searched", "搜索内容", "表单提交", "搜索发现"),
    ],
    "life": [
        ("store_viewed", "浏览门店", "页面浏览", "浏览互动"),
        ("product_added", "加入购物车", "业务动作", "核心转化"),
        ("order_submitted", "提交订单", "表单提交", "交易支付"),
        ("pay_succeeded", "支付成功", "业务动作", "交易支付"),
        ("coupon_claimed", "领取优惠券", "元素点击", "交易支付"),
        ("review_published", "发布评价", "业务动作", "内容消费"),
        ("order_cancelled", "取消订单", "业务动作", "交易支付"),
        ("delivery_tracked", "查看配送进度", "页面浏览", "浏览互动"),
        ("refund_applied", "申请退款", "业务动作", "交易支付"),
    ],
    "member": [
        ("membership_viewed", "查看会员页", "页面浏览", "浏览互动"),
        ("benefit_claimed", "领取权益", "业务动作", "核心转化"),
        ("membership_purchased", "购买会员", "业务动作", "交易支付"),
        ("renewal_clicked", "点击续费", "元素点击", "交易支付"),
        ("point_exchanged", "积分兑换", "业务动作", "核心转化"),
        ("task_completed", "完成成长任务", "业务动作", "核心转化"),
        ("invoice_requested", "申请开票", "业务动作", "设置管理"),
        ("level_upgraded", "会员等级提升", "业务动作", "核心转化"),
        ("benefit_detail_viewed", "查看权益详情", "页面浏览", "浏览互动"),
    ],
    "pay": [
        ("account_opened", "开立跨境账户", "业务动作", "核心转化"),
        ("kyc_submitted", "提交实名材料", "表单提交", "账号权限"),
        ("transfer_created", "创建转账", "业务动作", "交易支付"),
        ("transfer_succeeded", "转账成功", "业务动作", "交易支付"),
        ("fx_quoted", "查询汇率", "页面浏览", "浏览互动"),
        ("settlement_created", "生成结算单", "业务动作", "交易支付"),
        ("dispute_raised", "发起争议", "业务动作", "风控安全"),
        ("limit_exceeded", "超出限额", "异常错误", "风控安全"),
        ("invoice_downloaded", "下载账单", "元素点击", "设置管理"),
    ],
}

# 通用事件：每个产品都要有，覆盖端上最基础的生命周期与性能
GENERIC_EVENTS = [
    ("app_launch", "应用启动", "生命周期", "账号权限"),
    ("page_view", "页面浏览", "页面浏览", "浏览互动"),
    ("element_click", "元素点击", "元素点击", "浏览互动"),
    ("element_expose", "元素曝光", "元素曝光", "浏览互动"),
    ("search_submit", "提交搜索", "表单提交", "搜索发现"),
    ("api_error", "接口报错", "异常错误", "风控安全"),
    ("page_performance", "页面性能采集", "性能指标", "浏览互动"),
    ("session_start", "会话开始", "生命周期", "账号权限"),
    ("crash_report", "崩溃上报", "异常错误", "风控安全"),
    ("push_received", "收到推送", "业务动作", "通知触达"),
]

# 端 → (event_id 端标识, 上报方式, 端权重)
PLATFORM_META = {
    "iOS": ("ios", "客户端SDK实时上报", 0.42),
    "Android": ("and", "客户端SDK实时上报", 0.45),
    "Web": ("web", "客户端SDK批量上报", 0.40),
    "H5": ("h5", "客户端SDK批量上报", 0.22),
    "微信小程序": ("wmp", "客户端SDK批量上报", 0.30),
    "支付宝小程序": ("amp", "客户端SDK批量上报", 0.12),
    "抖音小程序": ("tmp", "客户端SDK批量上报", 0.10),
    "PC客户端": ("pc", "客户端SDK实时上报", 0.26),
    "服务端": ("srv", "服务端埋点", 0.34),
    "开放API": ("api", "服务端埋点", 0.20),
}

# 事件类型 → 私有属性模板 (属性名, 中文名, 作用域, 数据类型, 是否必传, 取值类型, 枚举, 单位)
PROP_TEMPLATES = {
    "页面浏览": [
        ("page_id", "页面ID", "事件私有属性", "字符串", True, "ID类", "", ""),
        ("stay_duration_ms", "停留时长", "事件私有属性", "整数", False, "连续数值", "", "毫秒"),
        ("referrer_page_id", "来源页面ID", "事件私有属性", "字符串", False, "ID类", "", ""),
    ],
    "页面曝光": [
        ("element_id", "曝光元素ID", "事件私有属性", "字符串", True, "ID类", "", ""),
        ("expose_ratio", "曝光面积占比", "事件私有属性", "小数", False, "连续数值", "", "百分比"),
        ("expose_duration_ms", "曝光时长", "事件私有属性", "整数", False, "连续数值", "", "毫秒"),
    ],
    "元素点击": [
        ("element_id", "点击元素ID", "事件私有属性", "字符串", True, "ID类", "", ""),
        ("click_position", "点击位置", "事件私有属性", "字符串", False, "枚举值",
         "first_screen|scroll|bottom_bar", ""),
    ],
    "元素曝光": [
        ("element_id", "曝光元素ID", "事件私有属性", "字符串", True, "ID类", "", ""),
        ("expose_ratio", "曝光面积占比", "事件私有属性", "小数", False, "连续数值", "", "百分比"),
    ],
    "表单提交": [
        ("form_id", "表单ID", "事件私有属性", "字符串", True, "ID类", "", ""),
        ("field_count", "字段数", "事件私有属性", "整数", False, "连续数值", "", "个"),
        ("submit_result", "提交结果", "事件私有属性", "字符串", True, "枚举值",
         "success|fail|validate_error", ""),
    ],
    "业务动作": [
        ("action_result", "动作结果", "事件私有属性", "字符串", True, "枚举值",
         "success|fail|partial", ""),
        ("biz_id", "业务对象ID", "事件私有属性", "字符串", True, "ID类", "", ""),
        ("amount", "金额", "事件私有属性", "小数", False, "金额类", "", "元"),
        ("duration_ms", "动作耗时", "事件私有属性", "整数", False, "连续数值", "", "毫秒"),
    ],
    "接口调用": [
        ("api_path", "接口路径", "事件私有属性", "字符串", True, "ID类", "", ""),
        ("http_status", "HTTP状态码", "事件私有属性", "整数", True, "连续数值", "", ""),
        ("latency_ms", "响应耗时", "事件私有属性", "整数", True, "连续数值", "", "毫秒"),
    ],
    "异常错误": [
        ("error_code", "错误码", "事件私有属性", "字符串", True, "ID类", "", ""),
        ("error_msg", "错误信息", "事件私有属性", "字符串", False, "自由文本", "", ""),
        ("stack_hash", "堆栈指纹", "事件私有属性", "字符串", False, "ID类", "", ""),
    ],
    "性能指标": [
        ("metric_name", "性能指标名", "事件私有属性", "字符串", True, "枚举值",
         "fcp|lcp|tti|api_p99|crash_free", ""),
        ("metric_value", "指标值", "事件私有属性", "小数", True, "连续数值", "", "毫秒"),
    ],
    "生命周期": [
        ("app_state", "前后台状态", "事件私有属性", "字符串", True, "枚举值",
         "foreground|background", ""),
        ("launch_mode", "启动方式", "事件私有属性", "字符串", False, "枚举值",
         "cold|warm|deeplink", ""),
    ],
}

# 公共属性（schema 里以 $ref 引用，不重复登记到属性表）
COMMON_PROPS = ["user_id", "device_id", "session_id", "platform", "app_version",
                "ts", "network_type"]

# 需求标题模板：(模板, 需求类型)
NEED_TEMPLATES = [
    ("支持{module}批量导出", "新增功能"),
    ("{module}列表增加组合筛选", "新增功能"),
    ("{module}支持自定义字段", "功能优化"),
    ("优化{module}首屏加载速度", "性能优化"),
    ("{module}增加操作审计日志", "合规整改"),
    ("{module}支持多端同步", "功能优化"),
    ("{module}增加权限分组", "新增功能"),
    ("{module}支持模板复用", "功能优化"),
    ("{module}批量操作支持撤销", "体验优化"),
    ("{module}详情页支持快捷跳转", "体验优化"),
    ("修复{module}在低版本系统的兼容问题", "缺陷修复"),
    ("{module}增加数据看板入口", "新增功能"),
    ("{module}支持扫码录入", "新增功能"),
    ("{module}优化搜索无结果提示", "体验优化"),
    ("{module}增加自动提醒", "新增功能"),
    ("{module}批量导入增加校验", "功能优化"),
    ("{module}接口 P99 延迟优化", "性能优化"),
    ("{module}支持国际化文案", "功能优化"),
    ("{module}补齐埋点与校验", "数据需求"),
    ("{module}支持离线缓存", "新增功能"),
    ("{module}危险操作增加二次确认", "体验优化"),
    ("{module}列表支持自定义排序", "体验优化"),
    ("{module}支持导出 PDF", "新增功能"),
    ("{module}优化空状态引导", "体验优化"),
]

# 指标口径：(编码, 中文名, 英文名, 类型, 主题域, 层级, 原子/派生, 单位, 小数位,
#            分子口径, 分母口径, 依赖事件名片段)
METRIC_SPECS = [
    ("growth.dau", "日活跃用户数", "DAU", "规模指标", "用户增长", "公司级北极星", "原子指标", "人", 0,
     "按 user_id 去重", "", "app_launch"),
    ("growth.mau", "月活跃用户数", "MAU", "规模指标", "用户增长", "一级指标", "派生指标", "人", 0,
     "滚动 30 日按 user_id 去重", "", "app_launch"),
    ("growth.stickiness", "DAU/MAU 粘性", "DAU/MAU", "比率指标", "用户增长", "一级指标", "派生指标", "百分比", 4,
     "当日 DAU", "滚动 30 日 MAU", "app_launch"),
    ("growth.new_user", "新增用户数", "New Users", "规模指标", "用户增长", "一级指标", "原子指标", "人", 0,
     "首次启动且当日注册去重", "", "session_start"),
    ("growth.channel_cac", "分渠道获客成本", "CAC", "金额指标", "用户增长", "二级指标", "派生指标", "元", 2,
     "渠道投放费用", "渠道新增付费用户数", "app_launch"),
    ("ret.d1", "次日留存率", "D1 Retention", "比率指标", "活跃留存", "一级指标", "派生指标", "百分比", 4,
     "昨日新增今日活跃用户数", "昨日新增用户数", "app_launch"),
    ("ret.d7", "7日留存率", "D7 Retention", "比率指标", "活跃留存", "一级指标", "派生指标", "百分比", 4,
     "7 日前新增今日活跃用户数", "7 日前新增用户数", "app_launch"),
    ("ret.d30", "30日留存率", "D30 Retention", "比率指标", "活跃留存", "二级指标", "派生指标", "百分比", 4,
     "30 日前新增今日活跃数", "30 日前新增用户数", "app_launch"),
    ("ret.churn", "用户流失率", "Churn Rate", "比率指标", "活跃留存", "一级指标", "派生指标", "百分比", 4,
     "连续 30 日未活跃用户数", "月初活跃用户数", "app_launch"),
    ("ret.resurrect", "回流用户数", "Resurrected Users", "规模指标", "活跃留存", "二级指标", "原子指标", "人", 0,
     "30 日未活跃后再次活跃去重", "", "session_start"),
    ("funnel.register.cvr", "注册转化率", "Register CVR", "比率指标", "转化漏斗", "一级指标", "派生指标", "百分比", 4,
     "完成注册事件去重人数", "进入注册页去重人数", "app_launch"),
    ("funnel.pay.cvr", "支付转化率", "Pay CVR", "比率指标", "转化漏斗", "公司级北极星", "派生指标", "百分比", 4,
     "支付成功事件去重人数", "进入收银台去重人数", "pay_succeeded"),
    ("funnel.order.cvr", "下单转化率", "Order CVR", "比率指标", "转化漏斗", "一级指标", "派生指标", "百分比", 4,
     "提交订单事件去重人数", "商品详情页浏览去重人数", "order_submitted"),
    ("funnel.signup.cvr", "表单提交成功率", "Form Success Rate", "比率指标", "转化漏斗", "二级指标", "派生指标", "百分比", 4,
     "提交成功事件数", "提交事件总数", "form_submitted"),
    ("trade.gmv", "商品交易总额", "GMV", "金额指标", "交易支付", "公司级北极星", "原子指标", "元", 2,
     "支付成功金额合计（含退款前）", "", "pay_succeeded"),
    ("trade.gmv_refund", "退款率", "Refund Rate", "比率指标", "交易支付", "二级指标", "派生指标", "百分比", 4,
     "退款金额合计", "GMV", "refund_applied"),
    ("trade.arpu", "每用户平均收入", "ARPU", "金额指标", "交易支付", "一级指标", "派生指标", "元", 2,
     "当日确认收入", "当日 DAU", "pay_succeeded"),
    ("trade.arppu", "每付费用户平均收入", "ARPPU", "金额指标", "交易支付", "一级指标", "派生指标", "元", 2,
     "当日确认收入", "当日付费用户数", "pay_succeeded"),
    ("trade.paying_rate", "付费率", "Paying Rate", "比率指标", "交易支付", "一级指标", "派生指标", "百分比", 4,
     "付费用户数", "DAU", "pay_succeeded"),
    ("trade.aov", "客单价", "AOV", "金额指标", "交易支付", "二级指标", "派生指标", "元", 2,
     "GMV", "支付订单数", "pay_succeeded"),
    ("content.consume_pv", "内容消费 PV", "Content PV", "计数指标", "内容消费", "一级指标", "原子指标", "次", 0,
     "内容浏览事件条数", "", "post_viewed"),
    ("content.consume_uv", "内容消费 UV", "Content UV", "规模指标", "内容消费", "一级指标", "原子指标", "人", 0,
     "内容浏览事件按用户去重", "", "post_viewed"),
    ("content.per_capita", "人均内容消费数", "Consume per User", "比率指标", "内容消费", "二级指标", "派生指标", "条", 2,
     "内容消费 PV", "内容消费 UV", "post_viewed"),
    ("content.publish_rate", "内容发布率", "Publish Rate", "比率指标", "内容消费", "二级指标", "派生指标", "百分比", 4,
     "发布内容去重人数", "DAU", "post_created"),
    ("content.report_rate", "内容举报率", "Report Rate", "比率指标", "内容消费", "诊断指标", "派生指标", "百分比", 6,
     "举报事件数", "内容曝光总数", "content_reported"),
    ("feature.penetration", "功能渗透率", "Feature Penetration", "比率指标", "功能使用", "一级指标", "派生指标", "百分比", 4,
     "功能使用 UV", "产品 DAU", "page_view"),
    ("feature.usage_uv", "功能使用 UV", "Feature UV", "规模指标", "功能使用", "二级指标", "原子指标", "人", 0,
     "功能相关事件按用户去重", "", "element_click"),
    ("feature.complete_rate", "功能完成率", "Feature Completion", "比率指标", "功能使用", "二级指标", "派生指标", "百分比", 4,
     "功能核心成功事件次数", "功能进入次数", "element_click"),
    ("feature.d1_retain", "功能次日留存率", "Feature D1", "比率指标", "功能使用", "二级指标", "派生指标", "百分比", 4,
     "使用该功能次日仍活跃用户数", "当日使用该功能用户数", "page_view"),
    ("feature.health", "功能使用健康度", "Feature Health", "复合指标", "功能使用", "诊断指标", "复合指标", "个", 2,
     "0.5×渗透率分位分 + 0.3×完成率分 + 0.2×次留分", "满分 100", "page_view"),
    ("stability.availability", "服务可用性", "Availability", "比率指标", "稳定性", "一级指标", "派生指标", "百分比", 6,
     "成功请求数", "总请求数（剔除健康检查）", "api_error"),
    ("stability.error_rate", "接口错误率", "Error Rate", "比率指标", "稳定性", "一级指标", "派生指标", "百分比", 6,
     "5xx 请求数", "总请求数", "api_error"),
    ("stability.p99", "P99 响应延迟", "P99 Latency", "分位数指标", "稳定性", "一级指标", "原子指标", "毫秒", 2,
     "请求延迟 99 分位", "", "page_performance"),
    ("stability.crash_rate", "崩溃率", "Crash Rate", "比率指标", "稳定性", "一级指标", "派生指标", "百分比", 6,
     "崩溃用户数", "DAU", "crash_report"),
    ("stability.mttr", "平均恢复时长", "MTTR", "时长指标", "稳定性", "一级指标", "派生指标", "分钟", 1,
     "故障恢复时间 - 告警时间 均值", "", "api_error"),
    ("stability.slo_attainment", "SLO 达成率", "SLO Attainment", "比率指标", "稳定性", "二级指标", "派生指标", "百分比", 4,
     "达标天数", "考核天数", "api_error"),
    ("cost.per_capita", "人均服务成本", "Cost per User", "金额指标", "成本收入", "二级指标", "派生指标", "元", 4,
     "云资源 + 人力成本", "月活用户数", "app_launch"),
    ("cost.gross_margin", "产品毛利率", "Gross Margin", "比率指标", "成本收入", "一级指标", "派生指标", "百分比", 4,
     "净收入 - 成本合计", "净收入", "pay_succeeded"),
    ("cost.nrr", "净收入留存率", "NRR", "比率指标", "成本收入", "一级指标", "派生指标", "百分比", 4,
     "期初 MRR + 扩张 - 收缩 - 流失", "期初 MRR", "contract_signed"),
    ("cost.ltv_cac", "LTV/CAC", "LTV/CAC", "比率指标", "成本收入", "二级指标", "派生指标", "个", 2,
     "用户生命周期价值", "获客成本", "pay_succeeded"),
    ("exp.primary_lift", "实验主指标提升幅度", "Primary Metric Lift", "比率指标", "实验", "一级指标", "派生指标", "百分比", 4,
     "实验组主指标均值 - 对照组均值", "对照组主指标均值", "page_view"),
    ("exp.p_value", "实验 p 值", "p-value", "分位数指标", "实验", "二级指标", "原子指标", "个", 6,
     "双侧检验 p 值", "", "page_view"),
    ("exp.srm", "样本比例失衡检验", "SRM p-value", "分位数指标", "实验", "诊断指标", "原子指标", "个", 6,
     "实际分流占比与设计占比的卡方检验", "", "page_view"),
    ("exp.sample_ratio", "累计样本完成率", "Sample Completion", "比率指标", "实验", "诊断指标", "派生指标", "百分比", 4,
     "实际样本量", "预估样本量", "page_view"),
    ("exp.win_rate", "实验胜出率", "Experiment Win Rate", "比率指标", "实验", "二级指标", "派生指标", "百分比", 4,
     "显著正向实验数", "已结束实验数", "page_view"),
]

# 需求来源 → 渠道明细
SOURCE_CHANNELS = {
    "用户反馈": ["App内反馈入口", "应用商店评论", "社群舆情"],
    "客服工单": ["客服工单系统"],
    "数据洞察": ["用户调研", "NPS问卷"],
    "竞品分析": ["竞品体验", "行业报告"],
    "老板指令": ["客户会议", "内部工单"],
    "销售需求": ["客户会议", "内部工单"],
    "运营活动": ["内部工单", "社群舆情"],
    "合规要求": ["内部工单", "监管要求"],
    "技术重构": ["内部工单"],
    "算法优化": ["内部工单", "数据洞察"],
}

# 发布单缩写（对外单号用）
RELEASE_ENVS = [("生产环境", 0.62), ("预发环境", 0.14), ("灰度环境", 0.14),
                ("测试环境", 0.07), ("开发环境", 0.02), ("灾备环境", 0.01)]

# 收入类型（产品维度的可收类型）
REVENUE_TYPES = {
    "community": [("广告收入", 0.72), ("增值服务", 0.28)],
    "life": [("交易佣金", 0.78), ("广告收入", 0.22)],
    "member": [("增值服务", 0.62), ("订阅收入", 0.38)],
    "sales": [("订阅收入", 0.80), ("技术服务费", 0.20)],
    "service": [("订阅收入", 0.72), ("一次性授权", 0.14), ("技术服务费", 0.14)],
    "collab": [("订阅收入", 0.88), ("增值服务", 0.12)],
    "lowcode": [("订阅收入", 0.68), ("技术服务费", 0.32)],
    "analytics": [("订阅收入", 0.74), ("技术服务费", 0.26)],
    "openapi": [("技术服务费", 0.66), ("订阅收入", 0.34)],
    "messaging": [("内部结算收入", 0.86), ("技术服务费", 0.14)],
    "algo": [("内部结算收入", 0.62), ("技术服务费", 0.38)],
    "ads": [("广告收入", 0.84), ("消耗收入", 0.16)],
    "pay": [("交易佣金", 0.70), ("技术服务费", 0.30)],
}

# 收入确认口径
REVENUE_RECOGNITION = {
    "订阅收入": "按期分摊", "消耗收入": "按消耗确认", "交易佣金": "按消耗确认",
    "广告收入": "按消耗确认", "增值服务": "一次性确认", "一次性授权": "一次性确认",
    "技术服务费": "完工百分比", "内部结算收入": "按期分摊",
}


def _weighted(rng, pairs):
    """按权重抽取，pairs = [(value, weight), ...]。"""
    total = sum(w for _, w in pairs)
    r = rng.random() * total
    acc = 0.0
    for k, w in pairs:
        acc += w
        if r <= acc:
            return k
    return pairs[-1][0]


def _j(obj):
    """紧凑 JSON（文本(JSON) 字段用）。"""
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def _ts(d, hh, mm, ss=0):
    return datetime(d.year, d.month, d.day, hh, mm, ss)


def _month_end_day(y, m):
    return K.month_end(y, m)


# ======================================================================
# 1. 产品线
# ======================================================================
def build_product_lines(nodes, employees, rng):
    """产品线：5 条一级（对齐事业群）+ 3 条二级。

    产品线负责人不是随便抓个人——必须是产品职能的 M2 以上管理者，
    且负责部门得是真实存在的产品部门，否则预算归集就对不上账。
    """
    prod_orgs = [n for n in nodes
                 if n["func_tag"] == "product" and n["is_leaf"]]
    leaders = {}
    for e in employees:
        if e.get("_is_leader") and e["_org"]["func_tag"] == "product":
            leaders.setdefault(e["org_id"], e)

    # 一级产品线 → 对应的事业群/产品部门关键字
    org_hint = {
        "PLC01": ["消费产品部"],
        "PLC02": ["SaaS 产品部"],
        "PLC03": ["数据平台部", "基础架构部", "算法中心"],
        "PLC04": ["商业化产品组", "商务运营部", "市场部"],
        "PLC05": ["海外产品部"],
        "PLC0101": ["社交产品组", "内容运营部"],
        "PLC0201": ["协作产品组"],
        "PLC0202": ["数据看板产品组"],
    }
    budget = {"PLC01": 56000000, "PLC02": 78000000, "PLC03": 42000000,
              "PLC04": 26000000, "PLC05": 18000000,
              "PLC0101": 22000000, "PLC0201": 31000000, "PLC0202": 24000000}

    rows = []
    seq = K.Seq("PL", 3)
    for code, name, level, parent_code, model, billing, position in PRODUCT_LINES:
        pid = seq.next()
        parent_id = ""
        if parent_code:
            parent_id = next(r["product_line_id"] for r in rows
                             if r["product_line_code"] == parent_code)
        # 负责部门
        cand_orgs = [n for n in nodes if any(h in n["org_name"] for h in org_hint[code])]
        if not cand_orgs:
            cand_orgs = prod_orgs
        org = rng.choice(cand_orgs)
        owner = leaders.get(org["org_id"])
        if owner is None:
            pool = [e for e in employees
                    if e["_org"]["func_tag"] == "product"
                    and e["grade_code"] in ("M1", "M2", "M3", "M4", "P8", "P9")]
            owner = rng.choice(pool) if pool else rng.choice(employees)
            org = next(n for n in nodes if n["org_id"] == owner["org_id"])

        launch = date(2021, 9 + (level - 1) * 2, rng.randint(1, 27))
        if launch < C.FOUNDED:
            launch = C.FOUNDED + timedelta(days=rng.randint(70, 160))
        status = "成熟期" if code in ("PLC01", "PLC02", "PLC0101", "PLC0201") else (
            "成长期" if code in ("PLC04", "PLC0202", "PLC03") else "孵化中")
        path = name if not parent_id else next(
            r["product_line_name"] for r in rows
            if r["product_line_id"] == parent_id) + "/" + name

        rows.append({
            "product_line_id": pid,
            "product_line_code": code,
            "product_line_name": name,
            "product_line_path": path,
            "parent_product_line_id": parent_id,
            "product_line_level": level,
            "product_line_owner_emp_id": owner["emp_id"],
            "product_line_owner_org_id": org["org_id"],
            "business_model": model,
            "billing_entity_type": billing,
            "product_line_status": status,
            "lifecycle_start_date": launch,
            "first_launch_date": launch,
            "shutdown_date": "",
            "annual_budget_amount": round(budget[code] * rng.uniform(0.92, 1.08), 2),
            "strategic_positioning": position,
            "is_pnl_accountable": 0 if code == "PLC03" else 1,
            "finance_account_code": f"GL-{code}",
            "remark": "" if level == 1 else f"隶属 {parent_code} 下的细分产品线，独立核算",
        })
    return rows


# ======================================================================
# 2. 产品主数据
# ======================================================================
def build_products(lines, projects, employees, rng):
    """18 个产品。上线日期不早于公司成立日，核心产品控制在 6 个以内。"""
    line_by_code = {l["product_line_code"]: l for l in lines}
    prod_emps = [e for e in employees if e["_org"]["func_tag"] == "product"]
    tech_emps = [e for e in employees
                 if e["_org"]["func_tag"] == "tech" and e["grade_code"] in
                 ("P6", "P7", "P8", "P9")]
    rd_projects = [p for p in projects
                   if p["_cat"] in ("PC-RD-APP", "PC-RD-AI", "PC-RD-INFRA")]

    rows = []
    for i, (line_code, abbr, name, short, slug, ptype, pform, plats,
            launch_ym, kind, target_user, market, monet, core) in enumerate(PRODUCT_SPECS):
        product_id = f"PD{100001 + i:06d}"
        line = line_by_code[line_code]
        y, m = launch_ym
        launch = date(y, m, rng.randint(1, 27))
        if launch < C.FOUNDED + timedelta(days=60):
            launch = C.FOUNDED + timedelta(days=rng.randint(60, 120))
        plats_list = plats.split(",")

        # 负责人：产品部门 M1 及以上；技术负责人：研发 P7 以上
        pool = [e for e in prod_emps if e["grade_code"] in ("P6", "P7", "P8", "M1", "M2")]
        owner = rng.choice(pool) if pool else rng.choice(prod_emps)
        tech = rng.choice(tech_emps) if tech_emps else rng.choice(employees)
        owner_org = owner["org_id"]

        # 产品年龄决定规模：越早的产品注册用户越多
        age_months = K.months_between(launch, C.REF_DATE)
        is_consumer = target_user == "个人消费者"
        if is_consumer:
            reg = int(age_months * rng.uniform(180000, 620000))
        elif target_user == "内部员工":
            reg = int(rng.uniform(2600, 3400))
        else:
            reg = int(age_months * rng.uniform(4200, 16000))
        status = "已上线"
        if age_months < 6:
            status = "灰度中"
        status_time = _ts(C.REF_DATE - timedelta(days=rng.randint(20, 400)),
                          rng.randint(9, 19), rng.randint(0, 59))
        proj = rng.choice(rd_projects) if rd_projects and age_months < 60 else None

        rows.append({
            "product_id": product_id,
            "product_code": f"{line_code}-{i % 100 + 1:02d}",
            "product_name": name,
            "product_short_name": short,
            "product_line_id": line["product_line_id"],
            "product_type": ptype,
            "product_form": pform,
            "client_platforms": plats,
            "product_status": status,
            "current_version_no": "",       # 版本表生成后回填
            "first_launch_date": launch,
            "status_effective_time": status_time,
            "product_owner_emp_id": owner["emp_id"],
            "tech_owner_emp_id": tech["emp_id"],
            "org_id": owner_org,
            "target_user_group": target_user,
            "target_market": market,
            "monetization_status": monet,
            "registered_user_count": reg,
            "is_core_product": core,
            "project_code": proj["project_code"] if proj else "",
            "remark": "" if age_months > 12 else "上线未满一年，指标口径按月迭代",
            "_abbr": abbr,
            "_slug": slug,
            "_kind": kind,
            "_platforms": plats_list,
            "_launch": launch,
            "_consumer": is_consumer,
        })
    return rows


# ======================================================================
# 3. 版本
# ======================================================================
def build_versions(products, rng):
    """版本：只给"主力端"建版本历史，避免一个产品在 5 个端各刷 20 个版本。

    版本号严格递增：大版本提 MAJOR，功能版本提 MINOR，修复/热修补 PATCH。
    这是全表最容易被审计抓的一条——version_seq 必须和发布时间同向。
    """
    rows = []
    for p in products:
        plats = [x for x in p["_platforms"]
                 if x not in ("H5", "开放API", "服务端", "支付宝小程序", "抖音小程序")]
        if not plats:
            plats = ["Web"]
        # 消费类产品双端，B 端产品通常只发 Web/PC 客户端
        main_plats = plats[:2] if p["_consumer"] else plats[:1]
        age_months = K.months_between(p["_launch"], C.REF_DATE)
        n_ver = K.clamp(int(age_months / rng.uniform(3.2, 5.0)) + rng.randint(1, 3), 6, 26)

        # 主键规则是「产品ID+V+版本号」，不含端——所以同一产品的版本号
        # 必须全局唯一。两个端各自演进时（iOS 1.1.0 / Android 1.1.0）会撞号，
        # 真实世界里两端本来就不同步，这里撞号就把 PATCH 往前推，
        # 顺带把「Android 补丁比 iOS 多」这种真实差异显现出来。
        used_vno = set()
        for plat in main_plats:
            major, minor, patch = 1, 0, 0
            cursor = p["_launch"] + timedelta(days=rng.randint(10, 50))
            if plat != main_plats[0]:
                cursor = cursor + timedelta(days=rng.randint(3, 25))
            versions = []
            for seq in range(1, n_ver + 1):
                vtype = _weighted(rng, [("大版本", 0.13), ("功能版本", 0.52),
                                        ("修复版本", 0.27), ("紧急热修", 0.08)])
                if vtype == "大版本":
                    major, minor, patch = major + 1, 0, 0
                elif vtype == "功能版本":
                    minor, patch = minor + 1, 0
                else:
                    patch += 1
                vno = f"{major}.{minor}.{patch}"
                while vno in used_vno:
                    patch += 1
                    vno = f"{major}.{minor}.{patch}"
                used_vno.add(vno)
                if cursor > C.REF_DATE:
                    break
                versions.append((vno, seq, vtype, cursor))
                gap = {"大版本": rng.randint(240, 420), "功能版本": rng.randint(45, 130),
                       "修复版本": rng.randint(12, 45), "紧急热修": rng.randint(3, 12)}[vtype]
                cursor = cursor + timedelta(days=gap)

            for vno, seq, vtype, d in versions:
                age_days = (C.REF_DATE - d).days
                # 老版本已被覆盖，最新版本已发布，个别版本回滚过
                if seq == len(versions):
                    vstatus = "已回滚" if rng.random() < 0.05 else "已发布"
                elif age_days < 20:
                    vstatus = "灰度中" if rng.random() < 0.4 else "已发布"
                else:
                    vstatus = _weighted(rng, [("已发布", 0.90), ("已回滚", 0.06),
                                              ("已废弃", 0.04)])
                actual = (_ts(d, rng.randint(20, 23), rng.randint(0, 59))
                          if vstatus in ("已发布", "已回滚", "灰度中") else "")
                rows.append({
                    "product_version_id": f"{p['product_id']}-V{vno}",
                    "product_id": p["product_id"],
                    "client_platform": plat,
                    "version_no": vno,
                    "version_seq": seq,
                    "version_type": vtype,
                    "version_status": vstatus,
                    "code_freeze_time": _ts(d - timedelta(days=rng.randint(2, 9)),
                                            rng.randint(18, 21), rng.randint(0, 59)),
                    "submit_test_time": _ts(d - timedelta(days=rng.randint(1, 5)),
                                            rng.randint(10, 18), rng.randint(0, 59)),
                    "plan_release_time": _ts(d, rng.randint(20, 23), 0),
                    "actual_release_time": actual,
                    "force_update_policy": _weighted(rng, [("不强制", 0.55), ("提示更新", 0.32),
                                                          ("强制定向更新", 0.09),
                                                          ("强制全量更新", 0.04)]),
                    "min_supported_version": f"{max(1, int(vno.split('.')[0]) - 2)}.0.0",
                    "requirement_count": 0,          # 需求表生成后回填
                    "bug_fix_count": 0,              # 出缺陷表后回填（本模块无缺陷表）
                    "release_note": _j([
                        {"category": "新功能", "content": rng.choice(
                            ["线索池支持自定义字段", "看板支持订阅推送",
                             "支持批量导入校验", "新增转化漏斗模板"])},
                        {"category": "优化", "content": rng.choice(
                            ["列表首屏渲染提速", "搜索无结果提示优化",
                             "移动端操作反馈优化", "筛选条件记忆"])},
                        {"category": "修复", "content": rng.choice(
                            ["修复深色模式错位", "修复导出超时", "修复分页越界"])},
                    ]),
                    "is_gray_release": 1 if rng.random() < 0.62 else 0,
                    "install_user_count": 0,        # 使用汇总生成后回填
                    "version_penetration_rate": 0.0,
                    "_date": d, "_plat": plat, "_seq": seq,
                })
    return rows


# ======================================================================
# 4. 模块
# ======================================================================
def build_modules(products, employees, rng):
    """每个产品 5 个模块：3 个一级 + 2 个二级（挂在第 1、第 2 个一级下）。"""
    owners = [e for e in employees if e["_org"]["func_tag"] in ("product", "tech")]
    rows = []
    for p in products:
        spec = MODULES[p["_kind"]]
        main_plat = p["_platforms"][0]
        ids = []
        for idx, (mcode, mname) in enumerate(spec):
            mid = f"{p['product_id']}-M{idx + 1:03d}"
            level = 1 if idx < 3 else 2
            parent = "" if level == 1 else ids[0 if idx == 3 else 1]
            parent_name = "" if level == 1 else spec[0 if idx == 3 else 1][1]
            rows.append({
                "module_id": mid,
                "module_code": mcode,
                "module_name": mname,
                "product_id": p["product_id"],
                "parent_module_id": parent,
                "module_level": level,
                "module_full_path": mname if level == 1 else f"{parent_name}/{mname}",
                "module_type": ("页面容器" if idx == 0 else
                                "基础组件" if mcode in ("feature_store", "api_gateway",
                                                        "channel_gateway", "data_connector")
                                else "算法策略" if mcode in ("feed_recommend", "effect_monitor",
                                                             "online_serving", "bid_strategy")
                                else "业务功能"),
                "module_owner_emp_id": rng.choice(owners)["emp_id"],
                "client_platform": main_plat,
                "module_status": "已上线",
                "launch_date": p["_launch"] + timedelta(days=rng.randint(0, 120)),
                "offline_date": "",
                "repo_url": f"https://git.yunqi-tech.com/{p['_slug']}/{mcode}",
                "is_critical_path": 1 if idx == 0 else (1 if rng.random() < 0.2 else 0),
                "display_order": idx + 1,
                "_plat": main_plat,
                "_mcode": mcode, "_idx": idx,
            })
            ids.append(mid)
    return rows


# ======================================================================
# 5. 功能点
# ======================================================================
def build_features(products, modules, versions, employees, rng):
    """功能点：每个产品 20~25 个，名称由「名词+动作」组合，避免千篇一律。"""
    owners = [e for e in employees if e["_org"]["func_tag"] in ("product", "tech", "data")]
    mods_by_prod = {}
    for m in modules:
        mods_by_prod.setdefault(m["product_id"], []).append(m)
    vers_by_prod = {}
    for v in versions:
        vers_by_prod.setdefault(v["product_id"], []).append(v)

    rows = []
    seq = K.Seq("F", 8)
    for p in products:
        nouns = NOUNS[p["_kind"]]
        grid = [(n, a) for n in nouns for a in ACTIONS]
        rng.shuffle(grid)
        n_feat = rng.randint(20, 25)
        my_mods = mods_by_prod[p["product_id"]]
        my_vers = vers_by_prod.get(p["product_id"], [])
        launch_ceiling = min(C.REF_DATE, p["_launch"] + timedelta(days=1500))
        for j, ((nen, ncn), (aen, acn)) in enumerate(grid[:n_feat]):
            fid = seq.next()
            mod = my_mods[j % len(my_mods)]
            ftype = _weighted(rng, [("核心功能", 0.30), ("增值功能", 0.28),
                                    ("运营功能", 0.14), ("基础能力", 0.18),
                                    ("实验性功能", 0.04), ("后台配置", 0.06)])
            fstatus = _weighted(rng, [("已全量", 0.74), ("灰度中", 0.06),
                                      ("开发中", 0.05), ("设计中", 0.03),
                                      ("已关闭", 0.06), ("已下线", 0.05),
                                      ("已废弃", 0.01)])
            launch = K.rand_date(rng, p["_launch"] + timedelta(days=20), launch_ceiling)
            gray = launch - timedelta(days=rng.randint(3, 21))
            ver = rng.choice(my_vers)["product_version_id"] if my_vers else ""
            flag_type = _weighted(rng, [("无开关", 0.22), ("全量开关", 0.34),
                                        ("白名单开关", 0.12), ("百分比灰度", 0.18),
                                        ("用户属性定向", 0.08), ("实验开关", 0.06)])
            offline = ""
            if fstatus in ("已下线", "已废弃"):
                offline = launch + timedelta(days=rng.randint(90, 700))
                if offline > C.REF_DATE:
                    offline = C.REF_DATE - timedelta(days=rng.randint(1, 60))
            rows.append({
                "feature_id": fid,
                "feature_code": f"{mod['module_code']}.{nen}_{aen}",
                "feature_name": f"{ncn}{acn}",
                "product_id": p["product_id"],
                "module_id": mod["module_id"],
                "feature_type": ftype,
                "product_version_id": ver,
                "launch_date": launch,
                "gray_start_date": gray,
                "feature_status": fstatus,
                "flag_type": flag_type,
                "flag_key": "" if flag_type == "无开关" else
                f"{p['_slug']}.{nen}_{aen}",
                "entry_page_element_id": "",
                "is_paid_feature": 1 if (p["_kind"] not in ("community", "life")
                                         and rng.random() < 0.34) else 0,
                "usage_uv_30d": 0,      # 使用汇总生成后回填
                "penetration_rate_30d": 0.0,
                "feature_owner_emp_id": rng.choice(owners)["emp_id"],
                "offline_date": offline,
                "offline_reason": "" if not offline else _weighted(rng, [
                    ("使用率过低", 0.36), ("被新功能替代", 0.28), ("合规下架", 0.08),
                    ("成本过高", 0.10), ("业务调整", 0.12), ("技术栈淘汰", 0.06)]),
                "_product_id": p["product_id"],
                "_base_pen": {"核心功能": rng.uniform(0.26, 0.72),
                              "增值功能": rng.uniform(0.06, 0.24),
                              "运营功能": rng.uniform(0.03, 0.16),
                              "基础能力": rng.uniform(0.30, 0.80),
                              "实验性功能": rng.uniform(0.01, 0.05),
                              "后台配置": rng.uniform(0.01, 0.05)}[ftype],
                "_fstatus": fstatus,
            })
    return rows


# ======================================================================
# 6. 埋点事件字典
# ======================================================================
def build_events(products, modules, versions, employees, rng):
    """事件字典：粒度是 事件 × 上报端，所以同一事件在 iOS/Android 各一行。"""
    owners = [e for e in employees if e["_org"]["func_tag"] in ("data", "product")]
    mods_by_prod = {}
    for m in modules:
        mods_by_prod.setdefault(m["product_id"], []).append(m)
    vers_by_prod = {}
    for v in versions:
        vers_by_prod.setdefault(v["product_id"], []).append(v)

    rows = []
    for p in products:
        names = EVENT_LIB[p["_kind"]] + GENERIC_EVENTS
        plats = p["_platforms"]
        # 主力端全量登记，第二端按 0.75 概率复制，第三端少量
        for en, cn, etype, ecat in names:
            targets = [plats[0]]
            if len(plats) > 1 and rng.random() < 0.75:
                targets.append(plats[1])
            if len(plats) > 2 and rng.random() < 0.35:
                targets.append(plats[2])
            for plat in targets:
                psuffix, rmode, _w = PLATFORM_META[plat]
                eid = f"{p['_slug']}_{psuffix}_{en}"
                props = PROP_TEMPLATES[etype]
                req_cnt = sum(1 for x in props if x[4]) + len(COMMON_PROPS)
                schema = {
                    "$common": COMMON_PROPS,
                    "version": "v2.3",
                    "properties": [
                        {"name": x[0], "type": x[3], "required": x[4],
                         **({"enum": x[6].split("|")} if x[6] else {})}
                        for x in props],
                }
                core = 1 if (etype in ("业务动作", "表单提交")
                             and ecat in ("核心转化", "交易支付")) else 0
                launch = p["_launch"] + timedelta(days=rng.randint(5, 900))
                if launch > C.REF_DATE:
                    launch = C.REF_DATE - timedelta(days=rng.randint(10, 300))
                status = _weighted(rng, [("已上线", 0.88), ("已废弃", 0.06),
                                         ("已下线", 0.04), ("设计中", 0.02)])
                mod = rng.choice(mods_by_prod[p["product_id"]])
                ver = rng.choice(vers_by_prod.get(p["product_id"], [{"product_version_id": ""}])
                                 )["product_version_id"]
                rows.append({
                    "event_id": eid,
                    "event_name": en,
                    "event_name_cn": cn,
                    "event_type": etype,
                    "trigger_timing": (
                        f"用户点击「{cn.replace('点击', '').replace('上报', '')}」入口且请求发出前触发"
                        if etype == "元素点击" else
                        f"页面可见面积≥50% 且持续≥500ms 时触发「{cn}」上报"
                        if etype in ("页面曝光", "元素曝光") else
                        f"{cn}业务动作提交成功回调返回后触发，失败不发"
                        if etype in ("业务动作", "表单提交") else
                        f"页面进入前台并完成渲染后触发「{cn}」，同一次会话只报一次"
                        if etype in ("页面浏览", "生命周期") else
                        f"接口返回后按状态码触发「{cn}」，5xx 与超时必须上报"
                        if etype in ("接口调用", "异常错误", "性能指标") else
                        f"进入「{cn}」所绑定页面时触发"),
                    "report_platform": plat,
                    "report_mode": rmode,
                    "event_category": ecat,
                    "product_id": p["product_id"],
                    "module_id": mod["module_id"],
                    "tracking_plan_id": "",
                    "product_version_id": ver,
                    "property_schema": _j(schema),
                    "required_property_count": req_cnt,
                    "common_property_version": "v2.3",
                    "dedup_key": (f"{eid}+user_id+device_id+ts" if etype != "页面曝光"
                                  else f"{eid}+device_id+element_id+ts"),
                    "event_status": status,
                    "launch_date": launch,
                    "offline_date": (min(launch + timedelta(days=rng.randint(120, 600)),
                                         C.REF_DATE - timedelta(days=rng.randint(1, 60)))
                                     if status in ("已废弃", "已下线") else ""),
                    "daily_report_volume": 0,       # 明细生成后回填
                    "report_success_rate": round(rng.uniform(0.975, 0.9995), 4),
                    "is_core_event": core,
                    "event_owner_emp_id": rng.choice(owners)["emp_id"],
                    "caliber_note": ("含测试设备流量已剔除；跨端不合并" if rng.random() < 0.5
                                     else "曝光按去重键统计，重复曝光不计 PV"),
                    "_plat": plat, "_etype": etype, "_props": props,
                    "_product_id": p["product_id"], "_ename": en,
                    "_weight": round(rng.uniform(0.4, 3.2), 2),
                })
    return rows


def build_properties(events, rng):
    """事件属性字典：与 PDT06 的 property_schema 同源，保证 schema 可解析。"""
    rows = []
    for e in events:
        for (name, cn, scope, dtype, required, vkind, enum, unit) in e["_props"]:
            rows.append({
                "event_property_id": f"{e['event_id']}.{name}",
                "event_id": e["event_id"],
                "property_name": name,
                "property_name_cn": cn,
                "property_scope": scope,
                "data_type": dtype,
                "is_required": 1 if required else 0,
                "value_kind": vkind,
                "enum_values": enum,
                "value_min": 0 if vkind == "连续数值" else "",
                "value_max": (86400000 if unit == "毫秒" else
                              100 if unit == "百分比" else "") if vkind == "连续数值" else "",
                "value_unit": unit or "无",
                "default_value": "" if required else "unknown",
                "is_sensitive": 1 if name in ("user_id", "device_id", "mobile_no") else 0,
                "mask_rule": ("MD5哈希" if name in ("user_id", "device_id", "mobile_no")
                              else ""),
                "page_element_id": "",
                "property_version": "v1",
                "property_status": "启用",
                "effective_date": e["launch_date"],
                "expire_date": "",
                "caliber_note": (f"{e['event_name_cn']}的{cn}；枚举取值变更须升版"
                                 if enum else f"{e['event_name_cn']}的{cn}"),
            })
    return rows


# ======================================================================
# 7. 指标口径
# ======================================================================
def build_metrics(products, events, employees, rng):
    """45 条指标口径。基准事件按事件名片段匹配真实事件字典，匹配不上留空。"""
    owners = [e for e in employees if e["_org"]["func_tag"] == "data"]
    rows = []
    for i, (code, name_cn, name_en, mtype, subject, tier, mkind, unit, dec,
            num, den, ev_hint) in enumerate(METRIC_SPECS):
        mid = f"M{100001 + i:06d}"
        ev = None
        if ev_hint:
            cands = [e for e in events
                     if ev_hint in e["event_name"] or ev_hint in e["_ename"]]
            if cands:
                ev = rng.choice(cands)
        prod = None
        if code.startswith(("funnel.pay", "trade.")):
            cands = [p for p in products if p["_kind"] in ("life", "member", "pay")]
            prod = rng.choice(cands) if cands else None
        status = "已发布"
        eff = K.rand_date(rng, C.FOUNDED + timedelta(days=200),
                          C.REF_DATE - timedelta(days=90))
        rows.append({
            "metric_id": mid,
            "metric_code": code,
            "metric_name": name_cn,
            "metric_name_en": name_en,
            "metric_type": mtype,
            "subject_area": subject,
            "metric_tier": tier,
            "metric_kind": mkind,
            "numerator_def": num,
            # 分母口径只对比率指标有意义；复合指标写成"满分100"会污染口径
            "denominator_def": den if mtype == "比率指标" else "",
            "stat_granularity": ("日" if code.startswith(("growth.daily", "ret.d1", "stability"))
                                 else "日"),
            "time_caliber": ("事件发生时间" if "ret." not in code
                             else "自然日(0点切日)"),
            "dedup_dimension": ("用户ID" if "uv" in code or "dau" in code or "mau" in code
                                else "不去重"),
            "filter_condition": "is_test=0 AND is_robot=0 AND platform<>'内部测试端'",
            "event_id": ev["event_id"] if ev else "",
            "product_id": prod["product_id"] if prod else "",
            "metric_unit": unit,
            "decimal_places": dec,
            "target_value": round(rng.uniform(0.15, 0.95), 4) if mtype == "比率指标" else "",
            "alert_threshold": round(rng.uniform(0.08, 0.25), 4) if rng.random() < 0.7 else "",
            "metric_status": status,
            "effective_date": eff,
            "expire_date": "",
            "superseded_by_metric_id": "",
            "metric_owner_emp_id": rng.choice(owners)["emp_id"] if owners else "",
            "sql_example": _j({"dialect": "Hive",
                               "sql": f"SELECT {code.split('.')[-1]} FROM dws_metric_daily "
                                      f"WHERE metric_code='{code}' AND stat_date='2026-10-31'"}),
            "_code": code, "_subject": subject,
        })
    return rows


# ======================================================================
# 8. 需求单
# ======================================================================
def build_requirements(products, modules, versions, projects, employees, rng):
    """~2200 条需求。状态流转完整，且交付周期、按期标记与时间字段自洽。"""
    owners = [e for e in employees if e["_org"]["func_tag"] == "product"]
    mods_by_prod = {}
    for m in modules:
        mods_by_prod.setdefault(m["product_id"], []).append(m)
    vers_by_prod = {}
    for v in versions:
        vers_by_prod.setdefault(v["product_id"], []).append(v)
    proj_codes = [p["project_code"] for p in projects]

    rows = []
    seq = K.Seq("RQ", 8)
    for p in products:
        age_months = K.months_between(p["_launch"], C.REF_DATE)
        # 月均 2~4 条需求：18 个产品拉平到 2200 条量级
        n = int(age_months * rng.uniform(2.0, 4.2))
        n = K.clamp(n, 25, 135)
        my_mods = mods_by_prod[p["product_id"]]
        my_vers = vers_by_prod.get(p["product_id"], [])
        for _ in range(n):
            tpl, rtype = rng.choice(NEED_TEMPLATES)
            mod = rng.choice(my_mods)
            title = tpl.format(module=mod["module_name"])
            source = _weighted(rng, [("用户反馈", 0.24), ("客服工单", 0.14),
                                     ("数据洞察", 0.13), ("竞品分析", 0.09),
                                     ("老板指令", 0.06), ("销售需求", 0.16),
                                     ("运营活动", 0.08), ("合规要求", 0.04),
                                     ("技术重构", 0.04), ("算法优化", 0.02)])
            submit = K.rand_date(rng, p["_launch"], C.REF_DATE - timedelta(days=3))
            if submit > C.REF_DATE:
                submit = C.REF_DATE - timedelta(days=rng.randint(3, 40))
            status = _weighted(rng, [("已上线", 0.56), ("已上线", 0.04),
                                     ("开发中", 0.10), ("测试中", 0.05),
                                     ("待发布", 0.04), ("已排期", 0.05),
                                     ("评审中", 0.05), ("待评估", 0.04),
                                     ("已拒绝", 0.04), ("已搁置", 0.02),
                                     ("已取消", 0.01)])

            # RICE：触达取产品 DAU 量级的子集，投入人日 1~25
            reach = K.gauss_int(rng, 12000 if p["_consumer"] else 900, 6000 if p["_consumer"] else 600,
                                200, 300000 if p["_consumer"] else 12000)
            impact = rng.choice([3.0, 2.0, 1.0, 0.5, 0.25])
            confidence = rng.choice([1.00, 0.80, 0.50])
            effort = round(rng.uniform(1.0, 25.0), 1)
            rice = round(reach * impact * confidence / effort, 2)

            prio = _weighted(rng, [("P0", 0.05), ("P1", 0.24), ("P2", 0.42),
                                   ("P3", 0.22), ("P4", 0.07)])
            ver = rng.choice(my_vers)["product_version_id"] if my_vers else ""
            plan_online = submit + timedelta(days=rng.randint(7, 120))
            if plan_online > C.REF_DATE + timedelta(days=75):
                plan_online = C.REF_DATE + timedelta(days=rng.randint(1, 75))
            actual = ""
            lead_days = ""
            on_time = ""
            if status == "已上线":
                delay = rng.choice([0, 0, 0, 1, 2, 3, 5, 8, -1, -3])
                actual_d = plan_online + timedelta(days=delay)
                if actual_d > C.REF_DATE:
                    actual_d = C.REF_DATE - timedelta(days=rng.randint(0, 20))
                if actual_d < submit:
                    actual_d = submit + timedelta(days=rng.randint(2, 30))
                actual = _ts(actual_d, rng.randint(10, 22), rng.randint(0, 59))
                lead_days = round((actual_d - submit).days + rng.uniform(0, 1), 1)
                on_time = 1 if actual_d <= plan_online else 0
                ver = rng.choice(my_vers)["product_version_id"] if my_vers else ""
            approve = ""
            if status not in ("待评估",):
                # 审批是已发生动作：提交日已贴近基准日时，审批日会被推到未来。
                # 状态仍是"评审中"的说明还没批完，审批时间应该为空。
                appr_d = submit + timedelta(days=rng.randint(1, 12))
                if appr_d > C.REF_DATE:
                    if status in ("评审中", "已排期", "待发布"):
                        approve = ""
                    else:
                        appr_d = C.REF_DATE - timedelta(days=rng.randint(0, 3))
                if appr_d > submit and approve != "" or appr_d <= C.REF_DATE:
                    if appr_d > submit and appr_d <= C.REF_DATE:
                        approve = _ts(appr_d, rng.randint(9, 19), rng.randint(0, 59))
            parent = ""
            if rng.random() < 0.07:
                parent = f"RQ{max(1, seq.n - 5):08d}"
            rows.append({
                "requirement_id": seq.next(),
                "requirement_title": title,
                "product_id": p["product_id"],
                "module_id": mod["module_id"],
                "parent_requirement_id": parent,
                "requirement_source": source,
                "source_channel_detail": rng.choice(SOURCE_CHANNELS[source]),
                "requirement_type": rtype,
                "priority": prio,
                "priority_change_count": rng.choices([0, 1, 2, 3], [0.62, 0.26, 0.09, 0.03])[0],
                "requirement_status": status,
                "rice_reach": reach,
                "rice_impact": impact,
                "rice_confidence": confidence,
                "rice_effort": effort,
                "rice_score": rice,
                "kano_category": _weighted(rng, [("基本型", 0.34), ("期望型", 0.36),
                                                  ("兴奋型", 0.18), ("无差异", 0.10),
                                                  ("反向型", 0.02)]),
                "value_hypothesis": (f"若{title}，预期{mod['module_name']}相关转化率提升"
                                     f"{round(rng.uniform(1.0, 6.0), 1)}pp"),
                "acceptance_criteria": (f"{mod['module_name']}核心操作成功率 ≥ "
                                        f"{rng.randint(90, 99)}% 且 P99 延迟 ≤ "
                                        f"{rng.choice([300, 500, 800, 1200])}ms"),
                "submit_time": _ts(submit, rng.randint(9, 20), rng.randint(0, 59)),
                "approve_time": approve,
                "plan_online_date": plan_online,
                "actual_online_time": actual,
                "product_version_id": ver,
                "project_code": rng.choice(proj_codes) if proj_codes and rng.random() < 0.34 else "",
                "tracking_plan_id": "",
                "requester_emp_id": (rng.choice(owners)["emp_id"] if owners else ""),
                "owner_emp_id": rng.choice(owners)["emp_id"],
                "lead_time_days": lead_days,
                "is_on_time": on_time,
                "_submit": submit, "_status": status,
                "_product_id": p["product_id"],
            })
    return rows


# ======================================================================
# 9. 发布单
# ======================================================================
def build_releases(products, versions, requirements, employees, rng):
    """发布单：以版本为锚，生产环境为主，个别版本有热修/回滚。"""
    prod_by_id = {p["product_id"]: p for p in products}
    rel_owner = [e for e in employees if e["_org"]["func_tag"] in ("tech", "sre", "qa")]
    req_by_ver = {}
    for r in requirements:
        if r["product_version_id"]:
            req_by_ver[r["product_version_id"]] = req_by_ver.get(
                r["product_version_id"], 0) + 1

    rows = []
    seq = K.Seq("RL", 10)
    for v in versions:
        p = prod_by_id[v["product_id"]]
        d = v["_date"]
        # 老版本不再刷发布单：发布单是近两年的运维台账，
        # 2021~2023 的版本只留版本表，不占发布单行数
        if d < date(2024, 5, 1):
            continue
        n_rel = 1
        if rng.random() < 0.18:
            n_rel = 2
        for k in range(n_rel):
            rid = seq.next()
            rtype = ("紧急热修" if k == 1 else
                     _weighted(rng, [("常规发布", 0.78), ("配置变更", 0.10),
                                     ("数据变更", 0.05), ("紧急热修", 0.05),
                                     ("回滚重发", 0.02)]))
            env = _weighted(rng, RELEASE_ENVS)
            if k == 1:
                env = "生产环境"
            risk = _weighted(rng, [("低", 0.52), ("中", 0.36), ("高", 0.12)])
            if rtype in ("紧急热修", "回滚重发"):
                risk = "高"
            status = _weighted(rng, [("发布成功", 0.79), ("发布中", 0.04),
                                     ("待发布", 0.05), ("发布失败", 0.06),
                                     ("已回滚", 0.04), ("已取消", 0.02)])
            start = _ts(d + timedelta(days=k), rng.randint(20, 23), rng.randint(0, 59))
            if start > datetime(2026, 10, 31, 23, 59):
                start = datetime(2026, 10, 31, 21, 30)
            end = ""
            actual_start = ""
            if status in ("发布中", "发布成功", "发布失败", "已回滚"):
                actual_start = start
                if status != "发布中":
                    end = start + timedelta(minutes=rng.randint(8, 95))
            rollback = "未回滚"
            rollback_reason = ""
            rollback_minutes = ""
            if status == "已回滚" or (status == "发布成功" and rng.random() < 0.05):
                rollback = _weighted(rng, [("回滚成功", 0.88), ("回滚失败", 0.09),
                                           ("回滚中", 0.03)])
                rollback_reason = _weighted(rng, [
                    ("错误率超标", 0.34), ("核心接口超时", 0.24), ("资损", 0.06),
                    ("数据错乱", 0.10), ("用户投诉激增", 0.12), ("依赖故障", 0.10),
                    ("舆情风险", 0.04)])
                rollback_minutes = rng.randint(6, 70)
            gray = _weighted(rng, [("不灰度", 0.28), ("按用户ID取模", 0.26),
                                   ("按流量比例", 0.20), ("按城市地域", 0.10),
                                   ("白名单", 0.08), ("按用户属性", 0.05),
                                   ("按设备ID取模", 0.03)])
            rows.append({
                "release_id": rid,
                "release_no": f"{p['_abbr']}-{start.strftime('%Y%m%d')}-{k + 1:02d}",
                "product_id": p["product_id"],
                "product_version_id": v["product_version_id"],
                "release_env": env,
                "release_type": rtype,
                "risk_level": risk,
                "release_summary": (f"{v['version_no']} 上线：{p['product_short_name']}"
                                    f"相关需求 {req_by_ver.get(v['product_version_id'], 0)} 条 "
                                    f"+ 缺陷修复 {rng.randint(0, 12)} 条"),
                "requirement_count": req_by_ver.get(v["product_version_id"], rng.randint(0, 4)),
                "bug_fix_count": rng.randint(0, 14),
                "code_change_lines": K.gauss_int(rng, 1200, 900, 30, 12000),
                "approval_status": ("免审批（低风险自动通过）" if risk == "低" and rng.random() < 0.3
                                    else _weighted(rng, [("已通过", 0.86), ("审批中", 0.06),
                                                         ("待审批", 0.05), ("已驳回", 0.03)])),
                "approver_count": (1 if risk == "低" else rng.randint(2, 5)),
                "plan_release_time": _ts(d, rng.randint(20, 22), 0),
                "actual_start_time": actual_start,
                "actual_end_time": end,
                "release_status": status,
                "gray_strategy": gray,
                "initial_gray_ratio": (rng.choice([0.001, 0.01, 0.05, 0.10, 0.30, 0.50])
                                       if gray != "不灰度" else 1.0),
                "rollback_status": rollback,
                "rollback_reason": rollback_reason,
                "rollback_minutes": rollback_minutes,
                "error_rate_1h_after": round(rng.uniform(0.0002, 0.012), 6),
                "change_ticket_no": f"CHG{start.strftime('%Y%m%d')}{rng.randint(100, 999)}",
                "release_owner_emp_id": rng.choice(rel_owner)["emp_id"],
                "remark": "" if status == "发布成功" else "见发布群历史消息与回滚记录",
                "_product_id": p["product_id"], "_date": start.date(),
            })
    return rows


# ======================================================================
# 10. AB 实验
# ======================================================================
def build_experiments(products, features, metrics, requirements, employees, rng):
    """~120 个实验。p 值、置信区间、结论三者必须自洽。

    显著（p<alpha）时区间不能跨 0；不显著时区间必须跨 0；
    SRM 异常（srm_p_value<0.001）的实验直接判"实验无效"，禁止再给显著结论。
    """
    owners = [e for e in employees if e["_org"]["func_tag"] in ("data", "product", "algo")]
    feat_by_prod = {}
    for f in features:
        feat_by_prod.setdefault(f["product_id"], []).append(f)
    req_by_prod = {}
    for r in requirements:
        req_by_prod.setdefault(r["product_id"], []).append(r)
    metric_ids = [m["metric_id"] for m in metrics]
    guard_pool = ["崩溃率", "支付成功率", "接口错误率", "P99延迟", "退款率",
                  "投诉率", "人均时长"]
    layers = {"消费": ["layer_feed", "layer_checkout", "layer_member", "layer_search"],
              "企业": ["layer_onboarding", "layer_workspace", "layer_pricing",
                       "layer_report"]}

    rows = []
    seq = K.Seq("EXP", 8)
    for p in products:
        feats = feat_by_prod.get(p["product_id"], [])
        reqs = req_by_prod.get(p["product_id"], [])
        n = rng.randint(4, 9)
        for _ in range(n):
            eid = seq.next()
            feat = rng.choice(feats) if feats else None
            groups = rng.choices([2, 3, 4], [0.74, 0.20, 0.06])[0]
            if groups == 2:
                alloc = [50, 50]
            elif groups == 3:
                alloc = [34, 33, 33]
            else:
                alloc = [25, 25, 25, 25]
            labels = ["对照组", "实验组A", "实验组B", "实验组C"]
            alloc_str = "|".join(f"{labels[i]}:{alloc[i]}%" for i in range(groups))

            start = K.rand_date(rng, date(2024, 3, 1), C.REF_DATE - timedelta(days=10))
            # 大部分实验跑 14~42 天，少数超期挂在那里
            run_days = rng.choices([7, 14, 21, 28, 35, 42, 56, 90],
                                   [0.06, 0.22, 0.18, 0.24, 0.12, 0.10, 0.05, 0.03])[0]
            end_d = start + timedelta(days=run_days)
            if end_d > C.REF_DATE:
                status = _weighted(rng, [("运行中", 0.72), ("已暂停", 0.12),
                                         ("待评审", 0.08), ("草稿", 0.08)])
                end_d = None
            else:
                status = _weighted(rng, [("已结束", 0.86), ("已全量", 0.07),
                                         ("已终止", 0.07)])
            alpha = _weighted(rng, [("0.05", 0.78), ("0.10", 0.14), ("0.01", 0.08)])
            power = _weighted(rng, [("0.80", 0.72), ("0.85", 0.16), ("0.90", 0.12)])
            mde = round(rng.uniform(0.008, 0.06), 4)
            per_group = K.gauss_int(rng, 26000 if p["_consumer"] else 4200,
                                    14000 if p["_consumer"] else 2400,
                                    1200, 160000 if p["_consumer"] else 40000)
            actual = int(per_group * groups * rng.uniform(0.82, 1.35))

            # ---- 结论与统计量 ----
            conclusion = ""
            p_value = ""
            lift = ""
            ci_lo = ""
            ci_hi = ""
            srm_p = ""
            adopted = ""
            note = ""
            if status in ("已结束", "已全量", "已终止"):
                srm_bad = rng.random() < 0.06
                srm_p = round(rng.uniform(0.00001, 0.0009), 6) if srm_bad else \
                    round(rng.uniform(0.05, 0.98), 6)
                if status == "已终止" and rng.random() < 0.55:
                    conclusion = "提前终止"
                    note = "实验期出现护栏指标显著劣化，按流程提前终止"
                    # 提前终止 = 没跑够样本，主指标本就检不出差异：
                    # p 必须 ≥ alpha，区间必须跨 0，否则结论与统计量互相打脸
                    p_value = round(rng.uniform(float(alpha) + 0.004, 0.9), 6)
                    lift = round(rng.uniform(-0.05, 0.02), 4)
                    ci_lo = round(lift - abs(lift) - rng.uniform(0.004, 0.02), 6)
                    ci_hi = round(lift + abs(lift) + rng.uniform(0.004, 0.02), 6)
                elif srm_bad:
                    conclusion = "实验无效（SRM或埋点异常）"
                    note = "分流比例与设计严重不符，样本不可用，结论作废"
                    p_value = round(rng.uniform(float(alpha) + 0.004, 0.92), 6)
                    lift = round(rng.uniform(-0.03, 0.03), 4)
                    ci_lo = round(lift - abs(lift) - rng.uniform(0.004, 0.02), 6)
                    ci_hi = round(lift + abs(lift) + rng.uniform(0.004, 0.02), 6)
                else:
                    a = float(alpha)
                    # 扣掉 SRM 作废与提前终止后，整体显著率落在 60% 附近。
                    # 已全量 = 已经推全量了，那当初必然是显著正向，不能随机成不显著。
                    if status == "已全量":
                        significant = True
                    else:
                        significant = rng.random() < 0.58
                    if significant:
                        sign = 1 if (status == "已全量" or rng.random() < 0.72) else -1
                        lift = round(sign * rng.uniform(0.008, 0.11), 4)
                        p_value = round(rng.uniform(0.00005, max(0.0002, a - 0.002)), 6)
                        half = abs(lift) * rng.uniform(0.18, 0.62)
                        ci_lo = round(lift - half, 6)
                        ci_hi = round(lift + half, 6)
                        # 保证区间不跨 0
                        if sign > 0 and ci_lo <= 0:
                            ci_lo = round(abs(lift) * 0.08, 6)
                        if sign < 0 and ci_hi >= 0:
                            ci_hi = -round(abs(lift) * 0.08, 6)
                        conclusion = "显著正向" if sign > 0 else "显著负向"
                        note = (f"相对提升 {abs(lift) * 100:.1f}%，"
                                f"仅对{'新客' if rng.random() < 0.5 else '活跃老客'}显著")
                        if sign > 0:
                            adopted = 1 if rng.random() < 0.58 else 0
                        else:
                            adopted = 0
                    else:
                        lift = round(rng.uniform(-0.015, 0.015), 4)
                        p_value = round(rng.uniform(a + 0.004, 0.92), 6)
                        half = abs(lift) + rng.uniform(0.004, 0.02)
                        ci_lo = round(lift - half, 6)
                        ci_hi = round(lift + half, 6)
                        conclusion = "不显著"
                        note = "置信区间跨 0，未检出可信差异，维持原方案"

            rows.append({
                "experiment_id": eid,
                "experiment_name": (f"{feat['feature_name'] if feat else '核心链路'}"
                                    f"是否提升{'支付转化' if rng.random() < 0.4 else '功能渗透'}"),
                "product_id": p["product_id"],
                "feature_id": feat["feature_id"] if feat else "",
                "requirement_id": (rng.choice(reqs)["requirement_id"]
                                   if reqs and rng.random() < 0.55 else ""),
                "experiment_layer": _weighted(rng, [("页面层", 0.34), ("模块层", 0.24),
                                                    ("功能层" if False else "接口层", 0.14),
                                                    ("算法层", 0.16), ("策略层", 0.08),
                                                    ("产品层", 0.04)]),
                "layer_id": rng.choice(layers["消费"] if p["_consumer"] else layers["企业"]),
                "hypothesis": (f"若在{feat['feature_name'] if feat else '核心链路'}上做改动，"
                               f"主指标将相对提升 ≥{mde * 100:.1f}%，否则视为无效改造"),
                "experiment_type": _weighted(rng, [("A/B测试", 0.72), ("多变量测试MVT", 0.08),
                                                   ("分层正交实验", 0.08), ("灰度对比", 0.06),
                                                   ("A/A测试", 0.04),
                                                   ("准实验（前后对比）", 0.02)]),
                "randomization_unit": _weighted(rng, [("用户ID", 0.62), ("设备ID", 0.20),
                                                      ("会话ID", 0.06), ("订单ID", 0.05),
                                                      ("地域", 0.04), ("门店ID", 0.03)]),
                "allocation_method": _weighted(rng, [("哈希取模", 0.72), ("分层抽样", 0.16),
                                                     ("白名单定向", 0.08), ("时间片轮转", 0.04)]),
                "traffic_allocation": alloc_str,
                "traffic_ratio": round(rng.uniform(0.05, 0.6), 4),
                "control_definition": _weighted(rng, [("原版本对照组", 0.82),
                                                      ("空白对照组", 0.08),
                                                      ("历史基线对照", 0.07),
                                                      ("安慰剂对照组", 0.03)]),
                "group_count": groups,
                "primary_metric_id": rng.choice(metric_ids),
                "guardrail_metrics": ",".join(K.pick_many(
                    rng, [(g, 1.0) for g in guard_pool], rng.randint(2, 4))),
                "sample_size_per_group": per_group,
                "actual_sample_size": actual,
                "mde": mde,
                "statistical_power": float(power),
                "alpha": float(alpha),
                "start_time": _ts(start, rng.randint(8, 12), rng.randint(0, 59)),
                "end_time": _ts(end_d, rng.randint(20, 23), rng.randint(0, 59)) if end_d else "",
                "experiment_status": status,
                "run_days": run_days if end_d else (C.REF_DATE - start).days,
                "primary_metric_lift": lift,
                "p_value": p_value,
                "ci_lower": ci_lo,
                "ci_upper": ci_hi,
                "srm_p_value": srm_p,
                "conclusion": conclusion,
                "is_adopted": adopted,
                "conclusion_note": note,
                "owner_emp_id": rng.choice(owners)["emp_id"] if owners else "",
                "_start": start,
                "_product_id": p["product_id"],
            })
    return rows


# ======================================================================
# 11. 功能使用日汇总 + 埋点明细
# ======================================================================
DAU_BY_KIND = {
    "community": (260000, 90000), "life": (180000, 70000),
    "member": (95000, 40000), "sales": (14000, 5200),
    "service": (16000, 6000), "collab": (22000, 8000),
    "lowcode": (6200, 2600), "analytics": (9800, 3600),
    "openapi": (4200, 1800), "messaging": (2600, 900),
    "algo": (1900, 700), "ads": (7400, 2800),
    "pay": (52000, 18000),
}

# PDT19 允许的端（不含服务端/开放API，这两个端的"使用"落到 Web 控制台或 PC 客户端）
USAGE_PLATFORMS = ["iOS", "Android", "Web", "H5", "微信小程序", "支付宝小程序",
                   "抖音小程序", "PC客户端"]


def _dau_base(product):
    mu, sd = DAU_BY_KIND[product["_kind"]]
    return mu


def _dau_of(product, plat, day, rng_unused=None):
    """产品 × 端 × 日 DAU：带周末回落与月度趋势。

    这里不消费 rng（要在多处复算同一个值），用日期做确定性扰动，
    保证「渗透率 = 功能 UV ÷ 产品 DAU」在两张表之间对得上。
    """
    base = _dau_base(product)
    plat_factor = {"iOS": 0.42, "Android": 0.48, "Web": 0.30, "H5": 0.12,
                   "微信小程序": 0.26, "支付宝小程序": 0.07,
                   "抖音小程序": 0.05, "PC客户端": 0.18}.get(plat, 0.1)
    if not product["_consumer"]:
        plat_factor = {"Web": 0.86, "PC客户端": 0.34, "iOS": 0.12,
                       "Android": 0.10, "H5": 0.06}.get(plat, 0.1)
    weekday = day.weekday()
    week_factor = 1.0
    if weekday >= 5:
        week_factor = 0.62 if product["_consumer"] else 0.34
    elif weekday == 0:
        week_factor = 1.06
    month_factor = 1.0 + (day.month - 6) * (0.03 if product["_consumer"] else 0.022)
    noise = 1.0 + ((day.toordinal() * 37 % 23) - 11) / 100.0
    return max(120, int(base * plat_factor * week_factor * month_factor * noise))


def build_feature_usage(products, features, versions, rng):
    """功能 × 日 × 端 汇总，控制在 5 万行以内。

    指标之间全部用比例推导，不各自随机——否则渗透率会大于 1。
    """
    prod_by_id = {p["product_id"]: p for p in products}
    vers_by_prod = {}
    for v in versions:
        vers_by_prod.setdefault(v["product_id"], []).append(v)
    days = [date(2026, 8, 15) + timedelta(days=i) for i in range(78)]

    rows = []
    for f in features:
        p = prod_by_id[f["product_id"]]
        allowed = [x for x in p["_platforms"] if x in USAGE_PLATFORMS]
        if not allowed:
            allowed = ["Web"]
        n_plat = 2 if (len(allowed) > 1 and rng.random() < 0.40) else 1
        plats = allowed[:n_plat]
        my_vers = vers_by_prod.get(p["product_id"], [])
        ver = rng.choice(my_vers)["product_version_id"] if my_vers else ""
        base_pen = f["_base_pen"]
        kpi = 1 if f["feature_type"] in ("核心功能", "基础能力") and rng.random() < 0.7 else 0
        for pi, plat in enumerate(plats):
            prob = 0.92 if pi == 0 else 0.62
            for day in days:
                if rng.random() > prob:
                    continue
                if f["_fstatus"] in ("设计中", "开发中") and day < date(2026, 9, 20):
                    continue
                dau = _dau_of(p, plat, day)
                pen = K.clamp(base_pen * rng.uniform(0.82, 1.18)
                              * (1.0 if pi == 0 else 0.42), 0.002, 0.95)
                uv = max(1, int(dau * pen))
                per_user = rng.uniform(1.15, 5.8)
                pv = int(uv * per_user)
                entry = int(uv * rng.uniform(1.02, 1.35))
                complete_rate = K.clamp(rng.uniform(0.55, 0.97)
                                        * (1.0 if f["feature_type"] != "实验性功能" else 0.7),
                                        0.30, 0.995)
                complete = int(entry * complete_rate)
                d1 = K.clamp(rng.uniform(0.24, 0.68), 0.10, 0.9)
                retain = int(uv * d1)
                avg_dur = round(rng.uniform(18, 420), 2)
                crash = round(rng.uniform(0.0, 0.0042), 6) if rng.random() < 0.35 else 0.0
                err = round(rng.uniform(0.0002, 0.011), 6)
                health = round(K.clamp(
                    0.5 * min(1.0, pen / 0.6) * 100 + 0.3 * complete_rate * 100
                    + 0.2 * d1 * 100, 0, 100), 2)
                rows.append({
                    "feature_usage_id": f"{f['feature_id']}_{day.strftime('%Y%m%d')}_"
                                        f"{PLATFORM_META.get(plat, ('x',))[0]}_{ver or 'all'}",
                    "stat_date": day,
                    "feature_id": f["feature_id"],
                    "product_id": p["product_id"],
                    "platform": plat,
                    "product_version_id": ver,
                    "usage_uv": uv,
                    "usage_pv": pv,
                    "avg_usage_per_user": round(pv / uv, 2),
                    "entry_count": entry,
                    "complete_count": complete,
                    "complete_rate": round(complete / entry, 4),
                    "product_dau": dau,
                    "penetration_rate": round(uv / dau, 4),
                    "retain_d1_users": retain,
                    "feature_d1_retention": round(retain / uv, 4),
                    "avg_duration_sec": avg_dur,
                    "crash_rate": crash,
                    "error_rate": err,
                    "usage_health_score": health,
                    "data_completeness": round(rng.uniform(0.94, 0.9995), 4),
                    "is_in_kpi_scope": kpi,
                    "_pid": p["product_id"], "_plat": plat, "_uv": uv, "_pen": pen,
                })
    return rows


def build_event_log(products, events, versions, experiments, rng, target=76000):
    """埋点明细：按天抽样，8 万行以内。

    用户是**外部用户**——C 端消费者或 B 端客户员工，绝不是本公司 3000 名员工。
    这是与 HR 域数据混在一起时最容易穿帮的地方，所以这里单独建用户池。
    """
    prod_by_id = {p["product_id"]: p for p in products}
    ev_by_prod = {}
    for e in events:
        ev_by_prod.setdefault(e["_product_id"], []).append(e)
    vers_by_prod = {}
    for v in versions:
        vers_by_prod.setdefault(v["product_id"], []).append(v)
    exp_by_prod = {}
    for x in experiments:
        if x["experiment_status"] in ("运行中", "已结束", "已全量"):
            exp_by_prod.setdefault(x["_product_id"], []).append(x)

    # ---- 外部用户池 ----
    users = {}
    tenants = {}
    for p in products:
        base = _dau_base(p)
        n_user = K.clamp(int(base / 90), 260, 4200)
        if p["_consumer"]:
            users[p["product_id"]] = [f"CU{100000 + i:08d}"[:12] for i in range(n_user)]
        else:
            users[p["product_id"]] = [f"BU{100000 + i:08d}"[:12] for i in range(n_user)]
            tenants[p["product_id"]] = [f"CUS{20000 + i:06d}" for i in range(max(30, n_user // 6))]

    # ---- 事件权重（按事件类型决定量级：曝光/点击最多，错误最少）----
    type_weight = {"页面曝光": 3.0, "页面浏览": 3.4, "元素点击": 3.2,
                   "元素曝光": 2.6, "表单提交": 0.7, "业务动作": 1.0,
                   "接口调用": 1.4, "异常错误": 0.16, "性能指标": 0.5,
                   "生命周期": 0.9}

    days = [date(2026, 8, 20) + timedelta(days=i) for i in range(73)]
    day_w = []
    for d in days:
        w = 1.0
        if d.weekday() >= 5:
            w *= 0.72
        if d.month == 10:
            w *= 1.12
        day_w.append(w)
    tot_w = sum(day_w)

    # 产品权重按其 DAU 量级
    prod_w = [(p["product_id"], _dau_base(p) ** 0.55) for p in products]
    tot_pw = sum(w for _, w in prod_w)

    prov_city = [("广东", "深圳", 0.11), ("广东", "广州", 0.09),
                 ("北京", "北京", 0.13), ("上海", "上海", 0.12),
                 ("浙江", "杭州", 0.08), ("江苏", "南京", 0.06),
                 ("四川", "成都", 0.06), ("湖北", "武汉", 0.05),
                 ("山东", "青岛", 0.04), ("福建", "厦门", 0.04),
                 ("陕西", "西安", 0.03), ("湖南", "长沙", 0.03),
                 ("河南", "郑州", 0.03), ("重庆", "重庆", 0.03),
                 ("天津", "天津", 0.03), ("辽宁", "沈阳", 0.03),
                 ("香港", "香港", 0.05), ("新加坡", "新加坡", 0.04),
                 ("其他", "其他", 0.05)]
    channels = [("应用商店自然量", 0.26), ("信息流投放", 0.20), ("搜索投放", 0.14),
                ("社交裂变", 0.12), ("直接访问", 0.11), ("私域导流", 0.07),
                ("预装", 0.04), ("地推", 0.03), ("换量", 0.03)]
    devices = {
        "iOS": [("iPhone15,2", 0.18), ("iPhone14,5", 0.16), ("iPhone13,4", 0.14),
                ("iPhone12,1", 0.10), ("iPhone16,1", 0.12), ("iPad13,18", 0.05)],
        "Android": [("Xiaomi 14", 0.16), ("HUAWEI Mate 60", 0.14), ("OPPO Find X7", 0.11),
                    ("vivo X100", 0.10), ("HONOR Magic6", 0.08),
                    ("Redmi K70", 0.12), ("Samsung SM-S9180", 0.06)],
        "Web": [("Chrome 129 / Windows 11", 0.34), ("Chrome 128 / macOS 14", 0.22),
                ("Safari 18 / macOS 15", 0.16), ("Edge 129 / Windows 11", 0.14),
                ("Chrome 127 / Windows 10", 0.10)],
    }
    os_ver = {"iOS": ["iOS 18.1", "iOS 17.6.1", "iOS 17.4.1", "iOS 16.7.8"],
              "Android": ["Android 15", "Android 14", "Android 13", "Android 12"],
              "Web": ["Windows 11", "macOS 15", "macOS 14", "Windows 10"]}
    hours_c = [1, 1, 1, 1, 1, 2, 3, 5, 7, 8, 8, 9, 10, 10, 9, 8, 8, 9, 10, 12,
               14, 15, 12, 6]
    hours_b = [1, 1, 1, 1, 1, 1, 2, 4, 9, 14, 15, 14, 12, 14, 15, 15, 13, 9, 5,
               3, 2, 1, 1, 1]

    # 产品维度的累计分布：一次抽样决定"这条日志属于哪个产品"，
    # 否则 18 个产品各自随机会出现小产品行数反超大产品的问题
    prod_cum, acc = [], 0.0
    for pid, w in prod_w:
        acc += w / tot_pw
        prod_cum.append((pid, acc))

    rows = []
    seq = K.Seq("EL", 12)
    per_day = int(target / len(days))
    for di, day in enumerate(days):
        base = per_day
        if day.weekday() >= 5:
            base = int(base * 0.72)
        base = int(base * (1.12 if day.month == 10 else 1.0)
                   * rng.uniform(0.88, 1.12))
        for _ in range(base):
            r = rng.random()
            pid = next(p for p, c in prod_cum if r <= c)
            p = prod_by_id[pid]
            evs = ev_by_prod[pid]
            e = _weighted(rng, [(e, type_weight[e["_etype"]] * e.get("_weight", 1.0))
                               for e in evs])
            plat = e["_plat"]
            # ---- 时间：C 端晚高峰，B 端工作时段 ----
            if p["_consumer"]:
                hour = _weighted(rng, [(h, w) for h, w in enumerate(hours_c)])
            else:
                hour = _weighted(rng, [(h, w) for h, w in enumerate(hours_b)])
            minute, second = rng.randint(0, 59), rng.randint(0, 59)
            etime = datetime(day.year, day.month, day.day, hour, minute, second,
                             rng.randint(0, 999) * 1000)

            pool = users[pid]
            logged_in = plat not in ("服务端", "开放API") and rng.random() < 0.86
            uid = rng.choice(pool) if logged_in else ""
            dev_prefix = {"iOS": "IOS", "Android": "AND", "Web": "WEB",
                          "H5": "H5", "微信小程序": "WMP", "支付宝小程序": "AMP",
                          "抖音小程序": "TMP", "PC客户端": "PC",
                          "服务端": "SRV", "开放API": "API"}.get(plat, "OTH")
            did = f"{dev_prefix}{rng.getrandbits(48):012x}"

            # ---- 版本：近 3 个版本占绝大多数 ----
            my_vers = vers_by_prod.get(pid, [])
            same_plat = [v for v in my_vers if v["_plat"] == plat]
            if same_plat:
                tail = same_plat[-3:] if len(same_plat) >= 3 else same_plat
                ver = rng.choice(tail)["product_version_id"]
            else:
                ver = my_vers[-1]["product_version_id"] if my_vers else ""

            # ---- 属性 ----
            props = {}
            valid = True
            invalid_reason = ""
            for (name, _cn, _scope, dtype, required, vkind, enum, _unit) in e["_props"]:
                if vkind == "枚举值":
                    props[name] = rng.choice(enum.split("|"))
                elif vkind == "ID类":
                    props[name] = f"{name[:6].upper()}{rng.randint(10000, 99999)}"
                elif vkind == "金额类":
                    props[name] = round(rng.uniform(1, 3000), 2)
                elif vkind == "连续数值":
                    if _unit == "毫秒":
                        props[name] = rng.randint(30, 12000)
                    elif _unit == "百分比":
                        props[name] = round(rng.uniform(0.1, 1.0), 2)
                    else:
                        props[name] = rng.randint(1, 60)
                elif dtype == "布尔":
                    props[name] = rng.random() < 0.5
                else:
                    props[name] = f"{name}_{rng.randint(1, 999)}"
                if required and rng.random() < 0.004:
                    valid = False
                    invalid_reason = "必带属性缺失"
                    props.pop(name, None)
            props["app_version"] = ver.split("-V")[-1] if "-V" in ver else ""
            props["network_type"] = rng.choice(
                ["WiFi", "5G", "4G", "3G", "2G", "有线", "未知"])
            props["is_test_device"] = 0
            if not p["_consumer"] and pid in tenants:
                props["tenant_id"] = rng.choice(tenants[pid])
            # ---- 实验流量 ----
            is_exp, exp_id, exp_group = 0, "", ""
            pool_exp = exp_by_prod.get(pid, [])
            if pool_exp and rng.random() < 0.26:
                x = rng.choice(pool_exp)
                labels = ["对照组", "实验组A", "实验组B", "实验组C"]
                # 与 traffic_allocation 的组数一致
                n_g = x["group_count"]
                exp_group = labels[rng.randrange(n_g)]
                exp_id = x["experiment_id"]
                is_exp = 1

            if not valid:
                pass
            elif rng.random() < 0.006:
                valid = False
                invalid_reason = "爬虫流量"
            elif rng.random() < 0.004:
                valid = False
                invalid_reason = "测试设备"
            elif e["_etype"] in ("页面曝光", "元素曝光") and rng.random() < 0.012:
                valid = False
                invalid_reason = "重复上报"

            server_delta = rng.randint(1, 25) if plat not in ("服务端", "开放API") \
                else rng.randint(0, 2)
            stime = etime + timedelta(seconds=server_delta)
            if not valid and not invalid_reason:
                invalid_reason = "枚举值越界"
            skew = int((stime - etime).total_seconds() * 1000)

            rows.append({
                "event_log_id": seq.next(),
                "event_id": e["event_id"],
                "event_time": etime,
                "server_time": stime,
                "user_id": uid,
                "device_id": did,
                "session_id": f"{uid or did}-{int(etime.timestamp())}",
                "product_id": pid,
                "platform": plat,
                "product_version_id": ver,
                "page_element_id": "",
                "page_stay_duration": (props.get("stay_duration_ms", "")
                                       if e["_etype"] == "页面浏览" else ""),
                "event_properties": _j(props),
                "network_type": props["network_type"],
                "os_version": rng.choice(os_ver.get(
                    "iOS" if plat == "iOS" else
                    "Android" if plat == "Android" else "Web")),
                "device_model": (rng.choice(devices["iOS"])[0] if plat == "iOS" else
                                 rng.choice(devices["Android"])[0] if plat == "Android" else
                                 rng.choice(devices["Web"])[0]),
                "screen_resolution": rng.choice(["1179x2556", "1284x2778", "1080x2400",
                                                 "1440x3120", "1920x1080", "2560x1440"]),
                "geo_province": "",
                "geo_city": "",
                "channel_source": _weighted(rng, channels),
                "session_seq": rng.randint(1, 28),
                "is_first_day_first": 1 if rng.random() < 0.02 else 0,
                "is_exp_traffic": is_exp,
                "experiment_id": exp_id,
                "experiment_group": exp_group or ("未分组" if is_exp == 0 else ""),
                "is_valid_event": 1 if valid else 0,
                "invalid_reason": "" if valid else invalid_reason,
                "clock_skew": skew,
                "_pid": pid, "_etype": e["_etype"], "_event_id": e["event_id"],
            })
            prov, city = _weighted(
                rng, [((a, b), w) for a, b, w in prov_city])
            rows[-1]["geo_province"] = prov
            rows[-1]["geo_city"] = city
    return rows


# ======================================================================
# 12. 产品收入成本月汇总
# ======================================================================
MONTHLY_REVENUE = {
    "community": 6200000, "life": 5400000, "member": 2100000,
    "crm": 4300000, "cs": 3800000, "docs": 3100000, "lowcode": 2400000,
    "datasuite": 3600000, "asset": 1500000, "open": 1800000,
    "im": 900000, "rec": 700000, "llm": 1200000,
    "ads": 3300000, "mkt": 1900000, "growth": 1400000,
    "connect": 800000, "pay": 1600000,
}
MARGIN_TARGET = {
    "community": 0.56, "life": 0.48, "member": 0.66, "crm": 0.72,
    "cs": 0.71, "docs": 0.74, "lowcode": 0.66, "datasuite": 0.70,
    "asset": 0.64, "open": 0.68, "im": 0.24, "rec": 0.22, "llm": 0.38,
    "ads": 0.62, "mkt": 0.69, "growth": 0.71, "connect": 0.42, "pay": 0.58,
}


def build_revenue(products, rng):
    """产品 × 月 × 收入类型。成本四段拆分，毛利率落在该商业模式的合理带。"""
    rows = []
    for p in products:
        base = MONTHLY_REVENUE[p["_slug"]] * rng.uniform(0.85, 1.15)
        # 老产品收入更高，新产品还在爬坡
        age = K.months_between(p["_launch"], C.REF_DATE)
        ramp = K.clamp(age / 36.0, 0.18, 1.25)
        margin_t = MARGIN_TARGET[p["_slug"]]
        for m in C.MONTHS:
            trend = 1.0 + (m - 5) * 0.021
            total = base * ramp * trend * rng.uniform(0.93, 1.08)
            types = REVENUE_TYPES[p["_kind"]]
            # 同一产品同月的收入按类型拆，合计不重复计
            for rtype, share in types:
                amt = round(total * share, 2)
                deferred = ""
                if rtype == "订阅收入" and rng.random() < 0.86:
                    deferred = round(amt * rng.uniform(0.30, 0.52), 2)
                refund = round(amt * rng.uniform(0.004, 0.028), 2)
                net = round(amt - refund, 2)
                margin = K.clamp(margin_t + rng.uniform(-0.05, 0.05), 0.05, 0.88)
                total_cost = round(net * (1 - margin), 2)
                # 成本四段必须严格加总等于 total_cost，否则财务核对一定能查出来。
                # 三段占比先按比例归一到 0.90~0.97，余下留给"其他成本"，
                # 这样 other_cost 天然为正，不用 max(0, ...) 掩盖负数。
                l_share = rng.uniform(0.38, 0.52)
                c_share = rng.uniform(0.20, 0.32)
                ch_share = rng.uniform(0.08, 0.20)
                ssum = l_share + c_share + ch_share
                keep = rng.uniform(0.90, 0.97)
                labor = round(total_cost * l_share / ssum * keep, 2)
                cloud = round(total_cost * c_share / ssum * keep, 2)
                channel = round(total_cost * ch_share / ssum * keep, 2)
                other = round(total_cost - labor - cloud - channel, 2)
                gp = round(net - total_cost, 2)
                mrr = round(amt, 2) if rtype in ("订阅收入", "内部结算收入") else ""
                arr = round(mrr * 12, 2) if mrr != "" else ""
                paying = max(1, int(_dau_base(p) * rng.uniform(0.008, 0.06)))
                new_pay = max(1, int(paying * rng.uniform(0.06, 0.22)))
                churned = max(0, int(new_pay * rng.uniform(0.3, 0.85)))
                cac = round(rng.uniform(180, 2600) * (2.6 if p["_consumer"] else 1.0), 2)
                ltv = round(cac * rng.uniform(2.4, 6.2), 2)
                rows.append({
                    "product_revenue_id": f"{p['product_id']}_{C.FY_YEAR}{m:02d}_"
                                          f"{rtype}",
                    "accounting_month": f"{C.FY_YEAR}-{m:02d}",
                    "product_id": p["product_id"],
                    "product_line_id": p["product_line_id"],
                    "revenue_type": rtype,
                    "revenue_amount": amt,
                    "deferred_revenue_amount": deferred,
                    "refund_amount": refund,
                    "net_revenue": net,
                    "cloud_cost": cloud,
                    "labor_cost": labor,
                    "channel_cost": channel,
                    "other_cost": other,
                    "total_cost": total_cost,
                    "gross_profit": gp,
                    "gross_margin": round(gp / net, 4) if net else 0.0,
                    "paying_user_count": paying,
                    "new_paying_user_count": new_pay,
                    "churned_paying_user_count": churned,
                    "mrr": mrr,
                    "arr": arr,
                    "nrr": round(rng.uniform(0.96, 1.29), 4),
                    "cac": cac,
                    "ltv": ltv,
                    "ltv_cac_ratio": round(ltv / cac, 2),
                    "revenue_recognition": REVENUE_RECOGNITION[rtype],
                    "finance_check_status": _weighted(rng, [("已核对", 0.82),
                                                            ("未核对", 0.11),
                                                            ("有差异待查", 0.05),
                                                            ("已调整", 0.02)]),
                    "data_time": _ts(_month_end_day(C.FY_YEAR, m), 3, rng.randint(0, 59)),
                })
    return rows


def _clampd(d, lo, hi):
    """日期裁剪。common.py 没有 clamp_date，这里只保留 [lo, hi] 区间。"""
    if d < lo:
        return lo
    if d > hi:
        return hi
    return d


# ======================================================================
# 12. 页面与元素（PDT08）
# 页面是"壳"，元素是"可点击/可曝光的最小单位"，埋点事件挂在元素上。
# ======================================================================
PAGE_BLUEPRINT = [
    ("home", "首页", "首页"),
    ("list", "列表页", "列表页"),
    ("detail", "详情页", "详情页"),
    ("form", "表单页", "表单页"),
    ("result", "结果页", "结果页"),
    ("mine", "个人中心", "个人中心"),
    ("search", "搜索页", "搜索页"),
    ("setting", "设置页", "设置页"),
    ("landing", "活动落地页", "活动落地页"),
    ("guide", "新手引导页", "引导页"),
]

ELEMENT_BLUEPRINT = [
    ("banner", "顶部活动横幅", "横幅", 0, "顶部通栏"),
    ("btn_main", "主操作按钮", "按钮", 1, "首屏"),
    ("btn_sub", "次操作按钮", "按钮", 1, "首屏"),
    ("input_kw", "关键词输入框", "输入框", 1, "首屏"),
    ("tab_nav", "底部导航栏", "Tab页", 1, "底部导航"),
    ("card_item", "信息卡片", "卡片", 1, "信息流内嵌"),
    ("list_row", "列表条目", "列表项", 1, "第2屏"),
    ("icon_share", "分享图标", "图标", 1, "顶部通栏"),
    ("video_player", "视频播放器", "视频", 0, "首屏"),
    ("link_more", "查看更多链接", "富文本链接", 1, "第3屏及以后"),
    ("dialog_tip", "提示弹窗", "弹窗", 0, "浮层"),
    ("overlay_guide", "引导浮层", "浮层", 0, "浮层"),
]


def build_pages(products, modules, features, events, employees, rng):
    """页面与元素：每个产品 5~8 个页面、每页 3~5 个元素。

    页面挂在模块下，元素挂在页面下（parent_element_id / owner_page_id 双向自洽），
    元素的 event_id 指向 PDT06 里真实存在的点击/曝光事件。
    """
    owners = [e for e in employees
              if e["_org"]["func_tag"] in ("product", "tech", "design")]
    if not owners:
        owners = employees
    mods_by_prod = {}
    for m in modules:
        mods_by_prod.setdefault(m["product_id"], []).append(m)
    ev_by_prod = {}
    for e in events:
        ev_by_prod.setdefault(e["_product_id"], []).append(e)

    rows = []
    for p in products:
        plats = [x for x in p["_platforms"] if x in USAGE_PLATFORMS] or ["Web"]
        main_plat = plats[0]
        my_mods = mods_by_prod[p["product_id"]]
        click_evs = [e for e in ev_by_prod.get(p["product_id"], [])
                     if e["_etype"] in ("元素点击", "元素曝光", "页面浏览", "页面曝光")]
        n_page = min(rng.randint(7, 11), len(PAGE_BLUEPRINT))
        pages = rng.sample(PAGE_BLUEPRINT, n_page)
        order = 0
        for pi, (pcode, pname, ptype) in enumerate(pages):
            mod = my_mods[pi % len(my_mods)]
            page_code = f"{mod['module_code']}_{pcode}"
            page_id = f"{p['product_id']}_P_{page_code}"
            pstat = _weighted(rng, [("已上线", 0.86), ("开发中", 0.06),
                                    ("设计中", 0.04), ("已下线", 0.04)])
            plaunch = K.rand_date(rng, max(p["_launch"], mod["launch_date"]),
                                  C.REF_DATE - timedelta(days=20))
            poff = ""
            if pstat == "已下线":
                poff = _clampd(plaunch + timedelta(days=rng.randint(120, 640)),
                                    plaunch + timedelta(days=30), C.REF_DATE)
            order += 1
            rows.append({
                "page_element_id": page_id,
                "element_code": page_code,
                "element_name": f"{p['product_short_name']}{pname}",
                "node_type": "页面",
                "product_id": p["product_id"],
                "module_id": mod["module_id"],
                "parent_element_id": "",
                "owner_page_id": "",
                "page_path": f"/{mod['module_code']}/{pcode}",
                "page_type": ptype,
                "client_platform": main_plat,
                "node_depth": 0,
                "exposure_position": "",
                "display_order": order,
                "event_id": (rng.choice(click_evs)["event_id"] if click_evs else ""),
                "element_status": pstat,
                "launch_date": "" if pstat in ("设计中", "开发中") else plaunch,
                "offline_date": poff,
                "is_interactive": 0,
                "is_above_fold": 1,
                "design_url": f"https://figma.yunqi-tech.com/{p['_slug']}/{page_code}",
            })
            # ---- 元素 ----
            n_el = rng.randint(3, 5)
            els = rng.sample(ELEMENT_BLUEPRINT, n_el)
            for ei, (ecode, ename, etype, inter, pos) in enumerate(els):
                eid = f"{p['product_id']}_E_{page_code}_{ecode}"
                estat = _weighted(rng, [("已上线", 0.82), ("开发中", 0.07),
                                        ("设计中", 0.05), ("已下线", 0.06)])
                elaunch = ""
                eoff = ""
                if estat in ("已上线", "已下线"):
                    elaunch = K.rand_date(rng, max(plaunch, p["_launch"]),
                                          C.REF_DATE - timedelta(days=15))
                    if estat == "已下线":
                        eoff = _clampd(
                            elaunch + timedelta(days=rng.randint(90, 560)),
                            elaunch + timedelta(days=30), C.REF_DATE)
                ev = None
                if click_evs:
                    # 尽量让元素挂到同类事件上：视频/横幅走曝光，按钮走点击
                    want = ("元素曝光" if etype in ("横幅", "视频", "卡片")
                            else "元素点击")
                    cands = [e for e in click_evs if e["_etype"] == want]
                    ev = rng.choice(cands) if cands else rng.choice(click_evs)
                rows.append({
                    "page_element_id": eid,
                    "element_code": f"{page_code}_{ecode}",
                    "element_name": ename,
                    "node_type": etype,
                    "product_id": p["product_id"],
                    "module_id": mod["module_id"],
                    "parent_element_id": page_id,
                    "owner_page_id": page_id,
                    "page_path": "",
                    "page_type": "",
                    "client_platform": main_plat,
                    "node_depth": 1,
                    "exposure_position": pos,
                    "display_order": ei + 1,
                    "event_id": ev["event_id"] if ev else "",
                    "element_status": estat,
                    "launch_date": elaunch,
                    "offline_date": eoff,
                    "is_interactive": inter,
                    "is_above_fold": 1 if pos in ("首屏", "顶部通栏", "底部导航") else 0,
                    "design_url": f"https://figma.yunqi-tech.com/{p['_slug']}/{eid}",
                })
    return rows


# ======================================================================
# 13. 埋点方案（PDT09）
# 方案是"事件的上线批次"，一个方案带若干事件；事件字典回填 tracking_plan_id。
# ======================================================================
def build_tracking_plans(products, requirements, versions, events, employees, rng):
    """埋点方案 ~370 条，覆盖全部 666 条事件记录（事件 × 上报端粒度）。"""
    owners = [e for e in employees
              if e["_org"]["func_tag"] in ("data", "product")]
    if not owners:
        owners = employees
    req_by_prod = {}
    for r in requirements:
        req_by_prod.setdefault(r["product_id"], []).append(r)
    ver_by_prod = {}
    for v in versions:
        ver_by_prod.setdefault(v["product_id"], []).append(v)
    ev_by_prod = {}
    for e in events:
        ev_by_prod.setdefault(e["_product_id"], []).append(e)

    rows = []
    seq = K.Seq("TP", 8)
    for p in products:
        my_evs = ev_by_prod.get(p["product_id"], [])
        rng.shuffle(my_evs)
        reqs = req_by_prod.get(p["product_id"], [])
        vers = ver_by_prod.get(p["product_id"], [])
        i = 0
        while i < len(my_evs):
            take = min(len(my_evs) - i, _weighted(rng, [(1, 0.34), (2, 0.38),
                                                        (3, 0.22), (4, 0.06)]))
            chunk = my_evs[i:i + take]
            i += take
            pid = seq.next()
            plats = sorted({e["_plat"] for e in chunk})
            etypes = {e["_etype"] for e in chunk}
            if "性能指标" in etypes or "接口调用" in etypes:
                ptype = _weighted(rng, [("性能监测埋点", 0.6), ("新功能埋点", 0.4)])
            elif "页面曝光" in etypes or "元素曝光" in etypes:
                ptype = _weighted(rng, [("转化漏斗补点", 0.42),
                                        ("功能改版埋点", 0.34), ("新功能埋点", 0.24)])
            elif "表单提交" in etypes or "业务动作" in etypes:
                ptype = _weighted(rng, [("新功能埋点", 0.5), ("转化漏斗补点", 0.3),
                                        ("实验埋点", 0.12), ("合规整改补点", 0.08)])
            else:
                ptype = _weighted(rng, [("新功能埋点", 0.56), ("功能改版埋点", 0.28),
                                        ("实验埋点", 0.10), ("合规整改补点", 0.06)])
            status = _weighted(rng, [("已上线", 0.62), ("已验收", 0.10),
                                     ("待验收", 0.07), ("开发中", 0.06),
                                     ("已通过", 0.05), ("评审中", 0.04),
                                     ("草稿", 0.03), ("已废弃", 0.03)])
            ver = rng.choice(vers)["product_version_id"] if vers else ""
            req = rng.choice(reqs) if reqs and rng.random() < 0.55 else None
            base_d = (rng.choice(vers)["_date"] if vers
                      else p["_launch"] + timedelta(days=rng.randint(30, 400)))
            base_d = min(base_d, C.REF_DATE - timedelta(days=5))
            approve = ""
            launch = ""
            if status not in ("草稿", "评审中"):
                ap = base_d - timedelta(days=rng.randint(2, 18))
                if ap < C.FOUNDED:
                    ap = C.FOUNDED
                approve = _ts(ap, rng.randint(10, 19), rng.randint(0, 59))
            if status == "已上线":
                ld = base_d
                if ld > C.REF_DATE:
                    ld = C.REF_DATE
                launch = ld
            acc_m = _weighted(rng, [("测试环境抓包核对", 0.42),
                                    ("自动化校验脚本", 0.28),
                                    ("线上抽样核对", 0.20), ("双端对数比对", 0.10)])
            if status in ("草稿", "评审中", "开发中"):
                acc_r = "未验收"
                acc_issue = ""
            elif status == "已废弃":
                acc_r = _weighted(rng, [("部分通过", 0.5), ("不通过", 0.5)])
                acc_issue = rng.randint(1, 9)
            else:
                acc_r = _weighted(rng, [("全部通过", 0.74), ("部分通过", 0.22),
                                        ("不通过", 0.04)])
                acc_issue = (0 if acc_r == "全部通过" else rng.randint(1, 7))
            # 事件字典回填所属方案
            for e in chunk:
                if not e.get("tracking_plan_id"):
                    e["tracking_plan_id"] = pid
            rows.append({
                "tracking_plan_id": pid,
                "plan_name": (f"{req['requirement_title'][:22] if req else p['product_short_name']}"
                              f"埋点方案-{plats[0] if plats else 'Web'}"),
                "product_id": p["product_id"],
                "requirement_id": req["requirement_id"] if req else "",
                "product_version_id": ver,
                "plan_type": ptype,
                "cover_platforms": ",".join(plats) if plats else "Web",
                "event_count": len(chunk),
                "plan_status": status,
                "approve_time": approve,
                "plan_owner_emp_id": rng.choice(owners)["emp_id"],
                "acceptance_method": acc_m,
                "acceptance_result": acc_r,
                "acceptance_issue_count": acc_issue,
                "launch_date": launch,
                "doc_url": f"https://wiki.yunqi-tech.com/tracking/{pid}",
                "remark": ("" if acc_r in ("未验收", "全部通过")
                           else "遗留属性缺失问题已挂 TAPD 跟踪"),
            })
            if req is not None and not req.get("tracking_plan_id"):
                req["tracking_plan_id"] = pid
    return rows


# ======================================================================
# 14. 用户分层（PDT11）
# ======================================================================
SEGMENT_SPECS = [
    ("RFM分层", "rfm_champion", "重要价值客户", 1, "R高F高M高", (0, 30), (8, 99), (5000, 999999), None, None),
    ("RFM分层", "rfm_loyal", "重要保持客户", 2, "R中F高M高", (31, 90), (5, 99), (3000, 999999), None, None),
    ("RFM分层", "rfm_potential", "重要发展客户", 3, "R高F低M高", (0, 30), (1, 2), (3000, 999999), None, None),
    ("RFM分层", "rfm_new", "重要挽留客户", 4, "R低F高M高", (91, 365), (5, 99), (3000, 999999), None, None),
    ("RFM分层", "rfm_general", "一般价值客户", 5, "R高F低M低", (0, 30), (1, 2), (0, 2999), None, None),
    ("RFM分层", "rfm_at_risk", "一般保持客户", 6, "R低F高M低", (91, 365), (5, 99), (0, 2999), None, None),
    ("RFM分层", "rfm_lost", "流失客户", 7, "R极低F低M低", (366, 9999), (0, 1), (0, 2999), None, None),
    ("AARRR生命周期", "aarrr_acquisition", "获取阶段用户", 1, "", None, None, None, "获取Acquisition", "潜在用户"),
    ("AARRR生命周期", "aarrr_activation", "激活阶段用户", 2, "", None, None, None, "激活Activation", "新用户"),
    ("AARRR生命周期", "aarrr_retention", "留存阶段用户", 3, "", None, None, None, "留存Retention", "成长期"),
    ("AARRR生命周期", "aarrr_revenue", "变现阶段用户", 4, "", None, None, None, "变现Revenue", "成熟期"),
    ("AARRR生命周期", "aarrr_referral", "推荐阶段用户", 5, "", None, None, None, "推荐Referral", "成熟期"),
    ("用户价值分层", "value_super_vip", "超级高价值", 1, "", None, None, None, None, "成熟期"),
    ("用户价值分层", "value_vip", "高价值", 2, "", None, None, None, None, "成熟期"),
    ("用户价值分层", "value_mid", "中价值", 3, "", None, None, None, None, "成长期"),
    ("用户价值分层", "value_low", "低价值", 4, "", None, None, None, None, "衰退期"),
    ("用户价值分层", "value_negative", "负价值", 5, "", None, None, None, None, "流失用户"),
    ("活跃度分层", "active_high", "高频活跃", 1, "", None, None, None, None, "成熟期"),
    ("活跃度分层", "active_mid", "中频活跃", 2, "", None, None, None, None, "成长期"),
    ("活跃度分层", "active_low", "低频活跃", 3, "", None, None, None, None, "衰退期"),
    ("活跃度分层", "active_silent", "沉默用户", 4, "", None, None, None, None, "流失用户"),
    ("付费意愿分层", "pay_willing_high", "高付费意愿", 1, "", None, None, None, "变现Revenue", "成熟期"),
    ("付费意愿分层", "pay_willing_mid", "中付费意愿", 2, "", None, None, None, "变现Revenue", "成长期"),
    ("付费意愿分层", "pay_willing_low", "低付费意愿", 3, "", None, None, None, None, "衰退期"),
    ("内容偏好分层", "pref_news", "资讯偏好", 1, "", None, None, None, None, "成长期"),
    ("内容偏好分层", "pref_video", "视频偏好", 2, "", None, None, None, None, "成长期"),
    ("内容偏好分层", "pref_community", "社区互动偏好", 3, "", None, None, None, None, "成熟期"),
    ("内容偏好分层", "pref_shopping", "购物偏好", 4, "", None, None, None, "变现Revenue", "成熟期"),
]


def build_segments(products, employees, rng):
    """用户分层 ~28 条，六个体系各自成体系，层级从 1 开始排。"""
    owners = [e for e in employees
              if e["_org"]["func_tag"] in ("data", "product", "operation")]
    if not owners:
        owners = employees
    rows = []
    seq = K.Seq("SG", 6)
    for (system, code, name, level, rf, r_range, f_range, m_range,
         aarrr, lifecycle) in SEGMENT_SPECS:
        sid = seq.next()
        eff = K.rand_date(rng, C.FOUNDED + timedelta(days=180),
                          C.REF_DATE - timedelta(days=60))
        status = _weighted(rng, [("启用", 0.80), ("草稿", 0.07),
                                 ("停用", 0.10), ("已废弃", 0.03)])
        expire = ""
        if status in ("停用", "已废弃"):
            expire = _clampd(eff + timedelta(days=rng.randint(120, 700)),
                                  eff + timedelta(days=30), C.REF_DATE)
        conds = []
        if system == "RFM分层" and r_range:
            conds = [{"field": "recency_days", "op": "between",
                      "value": [r_range[0], r_range[1]]},
                     {"field": "frequency_90d", "op": "between",
                      "value": [f_range[0], f_range[1]]},
                     {"field": "monetary_365d", "op": "between",
                      "value": [m_range[0], m_range[1]]}]
        elif aarrr:
            conds = [{"field": "aarrr_stage", "op": "=", "value": aarrr}]
        else:
            conds = [{"field": "value_score", "op": "between",
                      "value": [max(0, 100 - level * 20), 100 - (level - 1) * 20]}]
        rows.append({
            "segment_id": sid,
            "segment_system": system,
            "segment_code": code,
            "segment_name": name,
            "segment_level": level,
            "product_id": "",
            "rule_definition": _j({"logic": "and", "conditions": conds,
                                   "refresh_time": "02:00"}),
            "r_score_range": (f"距今天数 {r_range[0]}-{r_range[1]} 天"
                              if (system == "RFM分层" and r_range) else ""),
            "f_score_range": (f"近90天消费 {f_range[0]}-{f_range[1]} 次"
                              if (system == "RFM分层" and f_range) else ""),
            "m_score_range": (f"近365天消费 {m_range[0]}-{m_range[1]} 元"
                              if (system == "RFM分层" and m_range) else ""),
            "aarrr_stage": aarrr or "",
            "lifecycle_stage": lifecycle or "",
            "include_rule_note": f"{rf or name}：{name}按{system}口径圈选，每日跑批",
            "default_strategy": _weighted(rng, [
                ("Push 每周不超过 3 条，大促期间不打扰", 0.34),
                ("发放 8 折券，单用户月限 2 张", 0.26),
                ("人工外呼优先，T+3 未转化转短信", 0.20),
                ("不做主动触达，仅站内信", 0.20)]),
            "estimated_size": K.gauss_int(rng, 260000 if level <= 2 else 90000,
                                          120000 if level <= 2 else 40000,
                                          800, 2600000),
            "refresh_frequency": _weighted(rng, [("每日", 0.62), ("每小时", 0.12),
                                                 ("实时", 0.06), ("每周", 0.14),
                                                 ("每月", 0.04), ("手动触发", 0.02)]),
            "segment_status": status,
            "effective_date": eff,
            "expire_date": expire,
            "owner_emp_id": rng.choice(owners)["emp_id"],
        })
    return rows


# ======================================================================
# 15. 服务等级目标（PDT12）
# ======================================================================
SLO_WINDOW_MINUTES = {"滚动7日": 10080, "滚动28日": 40320,
                      "自然月": 43200, "自然季度": 129600}
SLA_BY_TIER = {"P0核心链路": 5, "P1重要链路": 15,
               "P2一般链路": 30, "P3边缘链路": 120}
RATIO_SLI = ("可用性", "成功率", "错误率")


def build_slos(products, modules, employees, rng):
    """~30 条 SLO。可用性类的 error_budget_minutes = 窗口分钟 ×(1-target)。"""
    owners = [e for e in employees
              if e["_org"]["func_tag"] in ("sre", "tech", "devops")]
    if not owners:
        owners = employees
    mods_by_prod = {}
    for m in modules:
        mods_by_prod.setdefault(m["product_id"], []).append(m)

    rows = []
    seq = K.Seq("SLO", 6)
    for p in products:
        n = 2 if p["is_core_product"] else 1
        my_mods = mods_by_prod[p["product_id"]]
        for k in range(n):
            sid = seq.next()
            mod = my_mods[k % len(my_mods)]
            svc = f"{p['_slug']}-{mod['module_code'].replace('_', '-')}-api"
            sli = _weighted(rng, [("可用性", 0.44), ("延迟", 0.22), ("错误率", 0.14),
                                  ("成功率", 0.10), ("吞吐量", 0.04),
                                  ("饱和度", 0.03), ("数据新鲜度", 0.03)])
            tier = _weighted(rng, [("P0核心链路", 0.30), ("P1重要链路", 0.34),
                                   ("P2一般链路", 0.26), ("P3边缘链路", 0.10)])
            if k == 0 and p["is_core_product"]:
                tier = "P0核心链路"
            window = _weighted(rng, [("滚动7日", 0.34), ("滚动28日", 0.40),
                                     ("自然月", 0.20), ("自然季度", 0.06)])
            wm = SLO_WINDOW_MINUTES[window]
            if sli in RATIO_SLI:
                target = round(rng.choice([0.9990, 0.9995, 0.9999, 0.99900,
                                           0.99950, 0.99900]), 4)
                if tier == "P0核心链路":
                    target = round(rng.uniform(0.99940, 0.99990), 4)
                elif tier == "P3边缘链路":
                    target = round(rng.uniform(0.99500, 0.99900), 4)
                target = K.clamp(target, 0.9800, 0.9999)
                budget = round(wm * (1 - target), 2)
                sli_def = (f"{sli}=成功请求数÷总请求数，排除 4xx 客户端错误；"
                           f"数据源 {p['_slug']} 网关日志")
            elif sli == "延迟":
                target = round(rng.choice([200.0, 300.0, 500.0, 800.0, 1200.0]), 4)
                budget = round(wm * rng.uniform(0.002, 0.010), 2)
                sli_def = f"P99 延迟 ≤ {target:.0f}ms，按分钟聚合，超阈值分钟计为不达标"
            elif sli == "吞吐量":
                target = round(rng.uniform(800.0, 12000.0), 4)
                budget = round(wm * rng.uniform(0.002, 0.008), 2)
                sli_def = f"QPS ≥ {target:.0f} 的分钟占比 ≥ 99%，按网关 1 分钟粒度统计"
            elif sli == "饱和度":
                target = round(rng.uniform(0.55, 0.85), 4)
                budget = round(wm * (1 - target), 2)
                sli_def = f"CPU/连接池使用率 ≤ {target * 100:.0f}% 的采样点占比"
            else:  # 数据新鲜度
                target = round(rng.uniform(5.0, 120.0), 4)
                budget = round(wm * rng.uniform(0.002, 0.006), 2)
                sli_def = f"核心表数据延迟 ≤ {target:.0f} 分钟，按同步任务完成时间统计"
            eff = K.rand_date(rng, max(p["_launch"], C.FOUNDED) + timedelta(days=60),
                              C.REF_DATE - timedelta(days=40))
            status = _weighted(rng, [("生效中", 0.84), ("草稿", 0.05),
                                     ("已暂停", 0.07), ("已废弃", 0.04)])
            expire = ""
            if status == "已废弃":
                expire = _clampd(eff + timedelta(days=rng.randint(150, 600)),
                                      eff + timedelta(days=30), C.REF_DATE)
            rows.append({
                "slo_id": sid,
                "slo_name": f"{svc} {sli}{'目标' if sli == '延迟' else ' SLO'}",
                "product_id": p["product_id"],
                "module_id": mod["module_id"],
                "service_name": svc,
                "sli_type": sli,
                "sli_definition": sli_def,
                "slo_target": target,
                "slo_window": window,
                "evaluation_method": _weighted(rng, [("请求计数法", 0.56),
                                                     ("时间窗口法", 0.30),
                                                     ("混合法", 0.14)]),
                "error_budget_minutes": budget,
                "burn_rate_threshold": round(rng.choice([6.0, 9.0, 14.4, 24.0]), 2),
                "freeze_threshold": round(rng.choice([0.05, 0.10, 0.15, 0.20]), 4),
                "tier_level": tier,
                "response_sla_minutes": SLA_BY_TIER[tier],
                "slo_status": status,
                "effective_date": eff,
                "expire_date": expire,
                "owner_emp_id": rng.choice(owners)["emp_id"],
                "is_peak_protected": 1 if tier == "P0核心链路" else
                (1 if rng.random() < 0.25 else 0),
            })
    return rows


# ======================================================================
# 16. 内容标签（PDT13）
# ======================================================================
TAG_TREES = {
    "内容分类": [
        ("时政要闻", ["国内时政", "国际时政", "政策解读"]),
        ("财经商业", ["宏观经济", "公司报道", "资本市场"]),
        ("科技数码", ["人工智能", "消费电子", "互联网"]),
        ("娱乐明星", ["影视", "音乐", "明星八卦"]),
        ("体育竞技", ["足球", "篮球", "综合体育"]),
        ("生活服务", ["美食", "旅游", "家居"]),
        ("汽车出行", ["新车", "用车", "新能源"]),
        ("房产家居", ["楼市", "装修", "租房"]),
        ("教育学习", ["K12", "职业教育", "留学"]),
        ("健康医疗", ["养生", "疾病科普", "心理健康"]),
    ],
    "风险标签": [
        ("涉政风险", ["敏感政治人物", "敏感政治事件", "违规政治表述"]),
        ("涉黄风险", ["色情低俗", "擦边内容"]),
        ("涉暴涉恐", ["暴力血腥", "恐怖主义"]),
        ("涉赌涉毒", ["赌博", "毒品"]),
        ("未成年人保护", ["未成年人出镜", "未成年人消费诱导"]),
        ("广告法违规", ["绝对化用语", "虚假宣传"]),
        ("侵权风险", ["版权侵权", "商标侵权", "肖像权"]),
        ("隐私泄露", ["个人信息暴露", "位置信息暴露"]),
    ],
    "主题标签": [(x, []) for x in (
        "双十一", "春节", "开学季", "世界杯", "奥运会", "高考", "婚恋",
        "宠物", "露营", "健身", "减肥", "理财", "考公", "考研", "育儿",
        "养老", "副业", "citywalk", "国潮", "低碳")],
    "实体标签": [("人物", ["企业家", "明星", "运动员", "网红"]),
                 ("机构", ["上市公司", "政府机构", "高校"]),
                 ("地点", ["一线城市", "景区", "海外"]),
                 ("产品", ["手机", "汽车", "家电"])],
    "情感标签": [("正面情感", []), ("中性情感", []), ("负面情感", [])],
    "质量标签": [("优质内容", []), ("普通内容", []),
                 ("低质内容", []), ("标题党", [])],
    "人群偏好标签": [(x, []) for x in (
        "母婴人群", "数码极客", "美妆人群", "运动人群", "理财人群",
        "学生人群", "银发人群", "宠物人群", "汽车人群", "旅行人群")],
}
TAG_METHOD_BY_CATEGORY = {
    "内容分类": [("规则匹配", 0.46), ("人工标注", 0.28), ("模型预测", 0.26)],
    "主题标签": [("模型预测", 0.54), ("用户行为挖掘", 0.26), ("人工标注", 0.20)],
    "实体标签": [("模型预测", 0.72), ("规则匹配", 0.20), ("第三方引入", 0.08)],
    "情感标签": [("模型预测", 0.90), ("人工标注", 0.10)],
    "质量标签": [("模型预测", 0.48), ("人工标注", 0.36), ("用户行为挖掘", 0.16)],
    "风险标签": [("规则匹配", 0.44), ("模型预测", 0.40), ("人工标注", 0.16)],
    "人群偏好标签": [("用户行为挖掘", 0.78), ("规则匹配", 0.22)],
}
RISK_BY_TAG = {
    "涉政风险": ("违禁", "拦截不入库", "涉政"),
    "涉黄风险": ("高风险", "拦截不入库", "涉黄"),
    "涉暴涉恐": ("违禁", "拦截不入库", "涉恐"),
    "涉赌涉毒": ("违禁", "拦截不入库", "涉赌毒"),
    "未成年人保护": ("高风险", "转人工复审", "未成年人保护"),
    "广告法违规": ("中风险", "降权分发", "广告法违规"),
    "侵权风险": ("中风险", "仅自己可见", "侵权"),
    "隐私泄露": ("高风险", "拦截不入库", "隐私泄露"),
}


def build_content_tags(products, employees, rng):
    """~200 个标签，按 一级→二级→三级 建树，风险标签带处置动作。"""
    owners = [e for e in employees
              if e["_org"]["func_tag"] in ("operation", "data", "legal", "content")]
    if not owners:
        owners = employees
    rows = []
    seq = K.Seq("TG", 6)
    for category, tree in TAG_TREES.items():
        for root_name, children in tree:
            root_id = seq.next()
            # 不能用内置 hash()：字符串 hash 受 PYTHONHASHSEED 影响，
            # 同一份数据两次导出会得到不同 tag_code，破坏可复现性
            root_code = "tag_" + str(zlib.crc32(root_name.encode("utf-8")) % 100000)
            eff = K.rand_date(rng, C.FOUNDED + timedelta(days=120),
                              C.REF_DATE - timedelta(days=60))
            status = _weighted(rng, [("启用", 0.86), ("草稿", 0.05),
                                     ("停用", 0.06), ("已废弃", 0.03)])
            expire = ""
            if status in ("停用", "已废弃"):
                expire = _clampd(eff + timedelta(days=rng.randint(120, 600)),
                                      eff + timedelta(days=30), C.REF_DATE)
            risk, action, sens = RISK_BY_TAG.get(root_name, ("无风险", "不限流", "无"))
            rows.append({
                "content_tag_id": root_id,
                "tag_code": root_code,
                "tag_name": root_name,
                "tag_category": category,
                "parent_tag_id": "",
                "product_id": "",
                "tag_level": 1,
                "labeling_method": _weighted(rng, TAG_METHOD_BY_CATEGORY[category]),
                "risk_level": risk,
                "disposal_action": (action if risk != "无风险"
                                    else _weighted(rng, [("不限流", 0.9),
                                                         ("降权分发", 0.1)])),
                "sensitive_category": sens,
                "hit_content_count_30d": (K.gauss_int(rng, 42000, 26000, 60, 260000)
                                          if category == "内容分类"
                                          else K.gauss_int(rng, 6400, 5200, 20, 90000)),
                "precision_rate": round(rng.uniform(0.855, 0.995), 4),
                "tag_status": status,
                "effective_date": eff,
                "expire_date": expire,
                "owner_emp_id": rng.choice(owners)["emp_id"],
            })
            for child_name in children:
                cid = seq.next()
                ccode = f"{root_code}_c{seq.n:02d}"
                cstatus = _weighted(rng, [("启用", 0.90), ("草稿", 0.04),
                                          ("停用", 0.04), ("已废弃", 0.02)])
                cexpire = ""
                if cstatus in ("停用", "已废弃"):
                    cexpire = _clampd(eff + timedelta(days=rng.randint(90, 500)),
                                           eff + timedelta(days=30), C.REF_DATE)
                rows.append({
                    "content_tag_id": cid,
                    "tag_code": ccode,
                    "tag_name": child_name,
                    "tag_category": category,
                    "parent_tag_id": root_id,
                    "product_id": "",
                    "tag_level": 2,
                    "labeling_method": _weighted(
                        rng, TAG_METHOD_BY_CATEGORY[category]),
                    "risk_level": (risk if risk != "无风险" else
                                   _weighted(rng, [("无风险", 0.72),
                                                   ("低风险", 0.28)])),
                    "disposal_action": (action if risk != "无风险" else
                                        _weighted(rng, [("不限流", 0.88),
                                                        ("降权分发", 0.12)])),
                    "sensitive_category": sens,
                    "hit_content_count_30d": K.gauss_int(rng, 3600, 4200, 5, 60000),
                    "precision_rate": round(rng.uniform(0.845, 0.99), 4),
                    "tag_status": cstatus,
                    "effective_date": eff,
                    "expire_date": cexpire,
                    "owner_emp_id": rng.choice(owners)["emp_id"],
                })
    return rows


# ======================================================================
# 17. 需求评审记录（PDT15）
# ======================================================================
REVIEW_STAGES = ["需求初审", "需求评审会", "技术方案评审",
                 "设计评审", "数据埋点评审", "上线评审"]


def build_reviews(requirements, employees, rng):
    """~2000 条评审记录。评审时间必须晚于需求提交，结论与需求最终状态一致。"""
    hosts = [e for e in employees
             if e["_org"]["func_tag"] in ("product", "tech", "data", "design")]
    if not hosts:
        hosts = employees
    rows = []
    seq = K.Seq("RV", 10)
    for r in requirements:
        status = r["_status"]
        submit = r["_submit"]
        # 待评估的需求还没进评审会，约一半留空
        if status == "待评估" and rng.random() < 0.55:
            continue
        # 只有重点需求走完整评审链；P3/P4 多数直接排期，评审记录很少
        prio = r.get("priority", "P2")
        if prio in ("P3", "P4") and rng.random() < 0.88:
            continue
        if prio == "P2" and rng.random() < 0.62:
            continue
        if rng.random() > 0.90:
            continue
        if status in ("已拒绝", "已取消"):
            stages = ["需求初审", "需求评审会"]
            concl = ["通过", "驳回"]
        elif status == "已搁置":
            stages = ["需求初审", "需求评审会"]
            concl = ["通过", "暂缓"]
        elif status == "待评估":
            stages = ["需求初审"]
            concl = [_weighted(rng, [("暂缓", 0.42), ("退回修改", 0.34),
                                     ("有条件通过", 0.24)])]
        elif status == "评审中":
            stages = ["需求初审", "需求评审会"]
            concl = [_weighted(rng, [("通过", 0.52), ("有条件通过", 0.30),
                                     ("退回修改", 0.18)])] * 2
        else:
            stages = ["需求初审", "需求评审会", "技术方案评审"]
            if rng.random() < 0.55:
                stages.append("设计评审")
            if rng.random() < 0.42:
                stages.append("数据埋点评审")
            if status == "已上线" and rng.random() < 0.62:
                stages.append("上线评审")
            concl = ["通过"] * len(stages)
            # 中段插一次有条件通过，符合"评审会上提条件"的现实
            if rng.random() < 0.38:
                concl[1] = "有条件通过"
        t = submit
        for si, stage in enumerate(stages):
            gap = rng.randint(1, 9)
            t = t + timedelta(days=gap)
            if t > C.REF_DATE:
                t = C.REF_DATE
            c = concl[si] if si < len(concl) else "通过"
            need_note = c in ("有条件通过", "退回修改", "驳回", "暂缓")
            note = ""
            reject_reason = ""
            next_review = ""
            if need_note:
                note = _weighted(rng, [
                    (f"需补充{stage}所需的数据口径与验收标准，7 日内回填后重审", 0.34),
                    (f"技术方案与当前架构存在冲突，需先完成{stage}结论对齐", 0.26),
                    ("影响面评估不足，需补充灰度与回滚方案", 0.22),
                    ("需求价值证据不足，需补充用户访谈与数据支撑", 0.18)])
                if c in ("驳回", "暂缓"):
                    reject_reason = _weighted(rng, [
                        ("价值不清晰", 0.26), ("用户证据不足", 0.22),
                        ("技术不可行", 0.12), ("成本过高", 0.14),
                        ("与战略冲突", 0.06), ("重复需求", 0.08),
                        ("合规风险", 0.05), ("体验方案差", 0.04),
                        ("数据口径不清", 0.03)])
                if c in ("退回修改", "暂缓"):
                    nr = t + timedelta(days=rng.randint(3, 21))
                    if nr > C.REF_DATE:
                        nr = C.REF_DATE
                    next_review = _ts(nr, rng.randint(9, 18), rng.randint(0, 59))
            n_comment = rng.randint(2, 16)
            closed = int(n_comment * rng.uniform(0.55, 0.99))
            n_action = rng.randint(1, 9)
            done = int(n_action * rng.uniform(0.35, 1.0))
            rows.append({
                "review_id": seq.next(),
                "requirement_id": r["requirement_id"],
                "review_stage": stage,
                "review_round": 1,
                "product_id": r["product_id"],
                "review_time": _ts(t, rng.randint(9, 19), rng.randint(0, 59)),
                "review_form": _weighted(rng, [("线上会议", 0.46),
                                               ("线下会议", 0.24),
                                               ("异步文档评审", 0.24),
                                               ("邮件会签", 0.06)]),
                "review_conclusion": c,
                "condition_note": note,
                "reject_reason": reject_reason,
                "attendee_count": rng.randint(3, 16),
                "comment_count": n_comment,
                "comment_close_rate": round(closed / n_comment, 4),
                "review_duration_minutes": rng.choice([30, 45, 60, 90, 120]),
                "action_item_count": n_action,
                "action_item_done_rate": round(done / n_action, 4),
                "host_emp_id": rng.choice(hosts)["emp_id"],
                "next_review_time": next_review,
            })
    return rows


# ======================================================================
# 18. 灰度批次（PDT17）
# ======================================================================
def build_gray_batches(releases, products, rng):
    """~300 个灰度批次。同一发布内 gray_ratio 严格递增，最后一档 1.0000。"""
    by_pid = {p["product_id"]: _dau_base(p) for p in products}
    rows = []
    seq = K.Seq("GB", 10)
    for rel in releases:
        if rel["release_status"] == "已取消":
            continue
        # 配置类/低风险发布常直接全量，不进灰度流程
        if rel.get("release_type") in ("配置变更", "数据变更") and rng.random() < 0.55:
            continue
        first = float(rel["initial_gray_ratio"] or 0.01)
        ratios = []
        if rel["gray_strategy"] == "不灰度" or first >= 1.0:
            ratios = [1.0]
        else:
            cur = first
            ratios = [cur]
            while cur < 1.0 and len(ratios) < 4:
                cur = cur * rng.uniform(2.2, 4.2)
                ratios.append(round(min(cur, 1.0), 4))
            if ratios[-1] < 1.0:
                ratios.append(1.0)
            # 去重（乘完后可能正好落到 1.0 后又补一次）
            uniq = []
            for x in ratios:
                if not uniq or x > uniq[-1]:
                    uniq.append(x)
            ratios = uniq
        # 发布状态决定最后一批的归宿
        st = rel["release_status"]
        if st == "发布成功":
            tail_status = "已放量完成"
        elif st == "发布中":
            tail_status = "放量中"
        elif st == "发布失败":
            tail_status = "已中止"
        elif st == "已回滚":
            tail_status = "已回滚"
        else:
            tail_status = "待放量"
        base_dt = rel["actual_start_time"] or rel["plan_release_time"]
        if isinstance(base_dt, str) or base_dt == "":
            base_dt = datetime.combine(rel["_date"], datetime.min.time()).replace(hour=21)
        n = len(ratios)
        for bi, ratio in enumerate(ratios):
            is_last = (bi == n - 1)
            bstat = tail_status if is_last else (
                "待放量" if tail_status == "待放量" else "已放量完成")
            start = base_dt + timedelta(hours=bi * rng.randint(6, 30))
            if start > datetime(2026, 10, 31, 23, 0):
                start = datetime(2026, 10, 31, 20, 0)
            end = ""
            observe = ""
            scale = ""
            abort = ""
            if bstat in ("已放量完成", "已中止", "已回滚"):
                observe = round(rng.uniform(2.0, 72.0), 2)
                end = start + timedelta(hours=observe)
                if end > datetime(2026, 10, 31, 23, 59):
                    end = datetime(2026, 10, 31, 23, 30)
                    observe = round((end - start).total_seconds() / 3600.0, 2)
            if bstat == "已放量完成":
                scale = ("全量" if is_last else
                         _weighted(rng, [("继续放量", 0.72), ("维持观察", 0.28)]))
            if bstat in ("已中止", "已回滚"):
                abort = _weighted(rng, [
                    ("崩溃率超标", 0.28), ("错误率超标", 0.24), ("核心指标下跌", 0.18),
                    ("用户投诉", 0.12), ("资损", 0.05), ("依赖未就绪", 0.08),
                    ("其他批次已暴露问题", 0.05)])
            target_users = int(by_pid.get(rel["product_id"], 5000) * ratio)
            rows.append({
                "gray_batch_id": seq.next(),
                "release_id": rel["release_id"],
                "product_id": rel["product_id"],
                "batch_seq": bi + 1,
                "gray_ratio": round(ratio, 4),
                "target_rule": _j({"dimension": ("user_id" if rel["gray_strategy"] in
                                                 ("按用户ID取模", "按流量比例", "白名单")
                                                 else "device_id" if
                                                 rel["gray_strategy"] == "按设备ID取模"
                                                 else "city"),
                                   "percent": round(ratio, 4),
                                   "salt": f"gray_{rel['release_id'][-6:]}"}),
                "target_user_count": max(1, target_users),
                "covered_user_count": (max(1, int(target_users * rng.uniform(0.72, 0.99)))
                                       if bstat != "待放量" else ""),
                "start_time": start,
                "end_time": end,
                "observe_hours": observe,
                "batch_status": bstat,
                "scale_decision": scale,
                "abort_reason": abort,
                "watch_metrics": ",".join(K.pick_many(
                    rng, [("崩溃率", 1.0), ("支付成功率", 1.0), ("接口错误率", 1.0),
                          ("P99延迟", 1.0), ("转化率", 1.0), ("投诉量", 1.0)], 3)),
                "key_metric_delta": round(rng.uniform(-0.06, 0.06), 4),
                "crash_rate_delta": round(rng.uniform(-0.0012, 0.0018), 6),
                "decision_emp_id": rel["release_owner_emp_id"],
                "remark": "" if bstat == "已放量完成" else "见灰度看板与值守记录",
            })
            if bstat in ("已中止", "已回滚"):
                break
    return rows


# ======================================================================
# 8. 产品增长日汇总（PDT20）
# 口径刻意与 PDT19 共用 _dau_of：同一产品同一天，增长表的 DAU 必须
# 等于使用汇总表里各功能 UV 的合理上界，不能各算一套。
# ======================================================================
GROWTH_USER_TYPES = [("全部", 0.52), ("新客", 0.20), ("老客", 0.22), ("回流客", 0.06)]


def build_growth_daily(products, metrics, rng):
    """~5000 行。产品×日抽样，附一档"合并全端"。

    只抽最近 360 天里的一部分日期，保证能看出周内波动但不把表撑到十万级。
    """
    rows = []
    mom_metric = [m["metric_id"] for m in metrics if "dau" in m["_code"].lower()]
    days = [C.REF_DATE - timedelta(days=i) for i in range(360)]
    for p in products:
        plats = [x for x in p["_platforms"] if x in USAGE_PLATFORMS]
        if not plats:
            continue
        sample = K.pick_many(rng, [(d, 1.0) for d in days], min(24, len(days)))
        for day in sorted(sample):
            plat_all = _dau_of(p, plats[0], day)
            # 合并全端：各端 DAU 之和会重复计人，按 1/端数 折减
            all_dau = int(sum(_dau_of(p, x, day) for x in plats) * 0.42)
            for plat, base in [(x, _dau_of(p, x, day)) for x in plats] + [("合并全端", all_dau)]:
                for utype, share in GROWTH_USER_TYPES:
                    if utype == "全部":
                        dau = base
                    else:
                        dau = max(1, int(base * share))
                    wau = max(dau, int(dau * rng.uniform(2.6, 3.9)))
                    mau = max(wau, int(dau * rng.uniform(8.5, 13.0)))
                    new_u = (int(dau * rng.uniform(0.06, 0.16)) if utype in ("全部", "新客")
                             else 0)
                    ret_u = (int(dau * rng.uniform(0.03, 0.09)) if utype in ("全部", "回流客")
                             else 0)
                    churn_u = int(dau * rng.uniform(0.010, 0.032))
                    paying = int(dau * rng.uniform(0.018, 0.115))
                    arpu = round(rng.uniform(0.4, 6.8), 2)
                    rows.append({
                        "growth_id": f"{p['product_id']}_{day.strftime('%Y%m%d')}_"
                                     f"{_plat_code(plat)}_{_utype_code(utype)}",
                        "stat_date": day,
                        "product_id": p["product_id"],
                        "platform": plat,
                        "user_type": utype,
                        "dau": dau,
                        "wau": wau,
                        "mau": mau,
                        "dau_mau_ratio": round(dau / mau, 4),
                        "new_user_count": new_u,
                        "return_user_count": ret_u,
                        "churn_user_count": churn_u,
                        "active_rate": round(dau / max(mau, 1), 4),
                        "avg_duration_minutes": round(rng.uniform(2.4, 38.0), 2),
                        "avg_launch_count": round(rng.uniform(1.4, 9.6), 2),
                        "avg_page_views": round(rng.uniform(3.2, 46.0), 2),
                        "retention_d1": round(rng.uniform(0.22, 0.61), 4),
                        "retention_d7": round(rng.uniform(0.09, 0.34), 4),
                        "retention_d30": round(rng.uniform(0.04, 0.19), 4),
                        "churn_rate": round(churn_u / max(dau, 1), 4),
                        "paying_user_count": paying,
                        "paying_rate": round(paying / max(dau, 1), 4),
                        "arpu": arpu,
                        "arppu": round(arpu / max(rng.uniform(0.05, 0.14), 0.01), 2),
                        "revenue_amount": round(paying * arpu, 2),
                        "crash_user_count": int(dau * rng.uniform(0.0004, 0.0062)),
                        "crash_affect_rate": round(rng.uniform(0.0004, 0.0062), 4),
                        "caliber_version": rng.choice(["v2.1", "v2.2", "v3.0"]),
                        "_pid": p["product_id"],
                    })
    return rows


def _plat_code(plat):
    return {"iOS": "ios", "Android": "and", "Web": "web", "H5": "h5",
            "微信小程序": "wmp", "支付宝小程序": "amp", "抖音小程序": "tmp",
            "PC客户端": "pc", "合并全端": "all"}.get(plat, "all")


def _utype_code(utype):
    return {"全部": "all", "新客": "new", "老客": "old", "回流客": "back"}.get(utype, "all")


# ======================================================================
# 9. 转化漏斗日汇总（PDT21）
# 漏斗的"进入人数"必须和 PDT20 的 DAU 同量级，否则漏斗转化率会离谱。
# ======================================================================
FUNNEL_SPECS = [
    ("FN_REG", "注册转化漏斗", "获取Acquisition",
     ["启动应用", "进入注册页", "填写手机号", "获取验证码", "注册成功"]),
    ("FN_ACT", "激活转化漏斗", "激活Activation",
     ["启动应用", "完成新手引导", "首次完成核心动作", "七日内二次访问"]),
    ("FN_PAY", "付费转化漏斗", "变现Revenue",
     ["进入会员页", "点击开通", "选择套餐", "提交订单", "支付成功"]),
    ("FN_RET", "留存回访漏斗", "留存Retention",
     ["收到召回推送", "点击推送", "启动应用", "完成核心动作"]),
    ("FN_INV", "邀请推荐漏斗", "推荐Referral",
     ["进入邀请页", "生成邀请码", "好友点击链接", "好友注册成功"]),
    ("FN_LEAD", "线索转化漏斗", "获取Acquisition",
     ["访问落地页", "提交线索表单", "销售首次触达", "商机确认", "签约成交"]),
]
FUNNEL_DECAY = [(0.62, 0.86), (0.55, 0.80), (0.71, 0.92), (0.33, 0.61)]


def build_funnel_daily(products, events, rng):
    """~3000 行。漏斗编码+日期+端+步骤，step_seq 从 1 连续。"""
    ev_by_pid = {}
    for e in events:
        ev_by_pid.setdefault(e["_product_id"], []).append(e)
    rows = []
    days = [C.REF_DATE - timedelta(days=i) for i in range(180)]
    for p in products:
        plats = [x for x in p["_platforms"] if x in USAGE_PLATFORMS]
        if not plats:
            continue
        cands = ev_by_pid.get(p["product_id"], [])
        # 企业类产品只跑线索漏斗，消费类才跑注册/激活/付费/留存/邀请
        specs = [s for s in FUNNEL_SPECS
                 if not (p["_consumer"] is False and s[0] in
                         ("FN_REG", "FN_ACT", "FN_RET", "FN_INV"))]
        for raw_code, fname, stage, steps in specs:
            for day in K.pick_many(rng, [(d, 1.0) for d in days], 6):
                fcode = f"FN_{p['_abbr']}_{raw_code[3:]}"
                for plat in K.pick_many(rng, [(x, 1.0) for x in plats],
                                        min(2, len(plats))):
                    base = int(_dau_of(p, plat, day) * rng.uniform(0.08, 0.42))
                    enter = max(20, base)
                    prev = enter
                    for si, sname in enumerate(steps, start=1):
                        if si == 1:
                            conv = 1.0
                            cnt = enter
                        else:
                            lo, hi = FUNNEL_DECAY[min(si - 2, len(FUNNEL_DECAY) - 1)]
                            conv = round(rng.uniform(lo, hi), 4)
                            cnt = max(1, int(prev * conv))
                        drop = max(0, prev - cnt)
                        ev = rng.choice(cands) if cands else None
                        rows.append({
                            "funnel_id": f"{fcode}_{day.strftime('%Y%m%d')}_"
                                         f"{_plat_code(plat)}_{si:02d}",
                            "stat_date": day,
                            "funnel_code": fcode,
                            "funnel_name": fname,
                            "product_id": p["product_id"],
                            "platform": plat,
                            "aarrr_stage": stage,
                            "step_seq": si,
                            "step_name": sname,
                            "event_id": ev["event_id"] if ev else "",
                            "window_type": rng.choice(["当日完成", "24小时内完成",
                                                       "7日内完成"]),
                            "enter_user_count": cnt,
                            "step_filter": "" if si == 1 else f"step_seq={si - 1}",
                            "step_conversion_rate": conv,
                            "drop_user_count": "" if si == 1 else drop,
                            "total_conversion_rate": round(cnt / max(enter, 1), 4),
                            "step_drop_rate": ("" if si == 1
                                               else round(drop / max(prev, 1), 4)),
                            "avg_step_duration": round(rng.uniform(0.4, 260.0), 2),
                            "p90_step_duration": round(rng.uniform(2.0, 900.0), 2),
                            "abort_user_count": int(drop * rng.uniform(0.1, 0.4)),
                            "abort_rate": round(rng.uniform(0.02, 0.22), 4),
                            "control_conversion_rate": round(
                                min(1.0, max(0.0, conv - rng.uniform(-0.06, 0.06))), 4),
                            "conversion_rate_mom": round(rng.uniform(-0.08, 0.09), 4),
                            "data_completeness": round(rng.uniform(0.962, 0.999), 4),
                            "_pid": p["product_id"],
                        })
                        prev = cnt
    return rows


# ======================================================================
# 10. AB 实验分流明细（PDT23）
# 每组人数必须能汇总回 PDT22 的 actual_sample_size，否则实验表就成了孤岛。
# ======================================================================
UNIT_META = {"用户ID": "user", "设备ID": "device", "会话ID": "session",
             "订单ID": "order", "门店ID": "store", "地域": "region"}


def build_ab_assignments(experiments, rng):
    """~30000 行。按实验的 actual_sample_size 分摊到各组，组内随机取单元。"""
    rows = []
    for exp in experiments:
        if exp["experiment_status"] in ("草稿", "待评审"):
            continue
        used_units = set()
        total = int(exp["actual_sample_size"] or 0)
        if total <= 0:
            continue
        groups = ["对照组"] + [f"实验组{ch}" for ch in "ABCD"[:exp["group_count"] - 1]]
        per = max(1, total // len(groups))
        # 抽样行数：把 total 压到可承受的行数，但保留"每组人数"字段的真实量级
        n_sample = min(per, rng.randint(95, 165))
        unit = exp["randomization_unit"]
        utype = unit if unit in UNIT_META else "用户ID"
        overflow_p = rng.uniform(0.0, 0.04)
        for gi, grp in enumerate(groups):
            for k in range(n_sample):
                if utype == "用户ID":
                    uid = f"U{rng.randint(10000000, 99999999)}"
                elif utype == "设备ID":
                    uid = f"D{rng.randint(100000000, 999999999)}"
                elif utype == "会话ID":
                    uid = f"S{rng.randint(100000000, 999999999)}"
                elif utype == "订单ID":
                    uid = f"O{rng.randint(100000000, 999999999)}"
                elif utype == "门店ID":
                    uid = f"ST{rng.randint(1000, 9999)}"
                else:
                    uid = f"R{rng.randint(10000, 99999)}"
                while uid in used_units:
                    uid = f"{uid}X"
                used_units.add(uid)
                is_overflow = rng.random() < overflow_p
                astat = _weighted(rng, [("已转化", 0.16), ("已曝光", 0.52),
                                        ("已分流", 0.22), ("已退出", 0.07),
                                        ("无效", 0.03)])
                in_sample = True
                excl = ""
                if is_overflow:
                    astat = "无效"
                    in_sample = False
                    excl = "溢出流量"
                elif astat == "无效":
                    in_sample = False
                    excl = _weighted(rng, [("数据质量异常", 0.42),
                                           ("机器人流量", 0.33),
                                           ("分流后无曝光", 0.25)])
                elif astat == "已分流" and rng.random() < 0.35:
                    in_sample = False
                    excl = "分流后无曝光"
                exit_r = ""
                if astat == "已退出":
                    exit_r = _weighted(rng, [("实验终止", 0.34), ("用户注销", 0.22),
                                             ("切换分组", 0.12),
                                             ("命中更高优先级实验", 0.18),
                                             ("手动剔除", 0.14)])
                at = exp["_start"] + timedelta(days=rng.randint(0, max(1, exp["run_days"] or 14)))
                at = _clampd(at, C.FOUNDED, C.REF_DATE)
                first_exp = ""
                if astat in ("已曝光", "已转化"):
                    first_exp = datetime.combine(at, datetime.min.time()).replace(
                        hour=rng.randint(0, 23), minute=rng.randint(0, 59))
                rows.append({
                    "assignment_id": f"{exp['experiment_id']}_{uid}",
                    "experiment_id": exp["experiment_id"],
                    "unit_id": uid,
                    "unit_type": utype if utype in UNIT_META else "用户ID",
                    "experiment_group": grp,
                    "product_id": exp["product_id"],
                    "assign_time": datetime.combine(at, datetime.min.time()).replace(
                        hour=rng.randint(0, 23), minute=rng.randint(0, 59)),
                    "is_overflow": 1 if is_overflow else 0,
                    "assign_status": astat,
                    "is_analysis_sample": 1 if in_sample else 0,
                    "exit_reason": exit_r,
                    "exclude_reason": excl,
                    "group_flag": f"G{gi}",
                    "assign_batch": f"B{exp['experiment_id'][-4:]}_{gi}",
                    "bucket_hash": rng.randint(0, 999999),
                    "bucket_no": rng.randint(0, 999),
                    "first_exposure_time": first_exp,
                    "device_id": f"D{rng.randint(100000000, 999999999)}",
                    "app_version": rng.choice(["v3.1.0", "v3.2.0", "v3.3.0", "v4.0.0"]),
                    "config_version": f"cfg_{rng.randint(100, 999)}",
                    "_exp": exp["experiment_id"],
                    "_group": grp,
                })
    return rows


# ======================================================================
# 11. AB 实验指标结果（PDT24）
# p_value / CI / is_significant 必须与 PDT22 的结论同源，不能另掷骰子。
# ======================================================================
METRIC_ROLES = [("主指标", 0.42), ("护栏指标", 0.30), ("辅助指标", 0.20),
                ("探索性指标", 0.08)]


def build_ab_results(experiments, metrics, rng):
    """~1500 行。每个实验 4~9 条：主指标 + 护栏 + 辅助。"""
    by_id = {m["metric_id"]: m for m in metrics}
    rows = []
    for exp in experiments:
        if exp["experiment_status"] in ("草稿", "待评审"):
            continue
        n_metric = rng.randint(4, 9)
        role_pool = []
        for r, w in METRIC_ROLES:
            role_pool.append((r, w))
        primary = exp["primary_metric_id"]
        picks = [primary]
        guard = [g.strip() for g in (exp["guardrail_metrics"] or "").split(",") if g.strip()]
        for g in guard[:2]:
            if g not in picks:
                picks.append(g)
        for mid in K.pick_many(rng, [(m["metric_id"], 1.0) for m in metrics],
                               min(n_metric, len(metrics))):
            if mid not in picks:
                picks.append(mid)
            if len(picks) >= n_metric:
                break
        concl = exp["conclusion"]
        p_exp = float(exp["p_value"] or 0.5)
        lift = float(exp["primary_metric_lift"] or 0.0)
        for mid in picks[:n_metric]:
            if mid == primary:
                role = "主指标"
            elif mid in guard[:2]:
                role = "护栏指标"
            else:
                role = _weighted(rng, [("辅助指标", 0.72), ("探索性指标", 0.28)])
            grp = _weighted(rng, [("实验组A", 0.52), ("实验组B", 0.26),
                                  ("对照组", 0.16), ("实验组C", 0.06)])
            # 主指标沿用实验级 p 值，其余指标独立但沿用同一"显著与否"的倾向
            if role == "主指标":
                p = p_exp
                rl = lift
            else:
                if p_exp < float(exp["alpha"] or 0.05):
                    p = round(rng.uniform(0.0001, float(exp["alpha"] or 0.05) * 0.92), 6)
                else:
                    p = round(rng.uniform(float(exp["alpha"] or 0.05) + 0.005, 0.92), 6)
                rl = round(rng.uniform(-0.09, 0.11), 4)
            sig = p < float(exp["alpha"] or 0.05)
            if sig:
                direction = "正向" if rl >= 0 else "负向"
            else:
                direction = "无差异"
            se = max(1e-6, abs(rl) / max(1e-6, 1.96))
            half = 1.96 * se
            cl = round(rl - half, 6)
            ch = round(rl + half, 6)
            if not sig:
                # 不显著必须严跨 0（端点恰好为 0 也算没跨过），与 p 值同一事实
                if cl >= 0 or ch <= 0:
                    cl = min(cl, -0.0001)
                    ch = max(ch, 0.0001)
            mean = round(rng.uniform(0.04, 68.0), 6)
            rows.append({
                "ab_result_id": f"{exp['experiment_id']}_{mid}_"
                                f"{exp['_start'].strftime('%Y%m%d')}",
                "experiment_id": exp["experiment_id"],
                "metric_id": mid,
                "metric_role": role,
                "analysis_date": _clampd(exp["_start"] + timedelta(days=rng.randint(7, 60)),
                                         C.FOUNDED, C.REF_DATE),
                "analysis_window": _weighted(rng, [("实验全期", 0.52), ("近7日", 0.18),
                                                   ("近14日", 0.16), ("近28日", 0.14)]),
                "experiment_group": grp,
                "sample_size": max(30, int((exp["actual_sample_size"] or 1000)
                                           / max(1, exp["group_count"]))),
                "metric_mean": mean,
                "metric_std": round(mean * rng.uniform(0.18, 1.4), 6),
                "standard_error": round(se, 8),
                "diff_vs_control": round(rl * mean, 6),
                "relative_lift": rl,
                "p_value": p,
                "ci_lower": cl,
                "ci_upper": ch,
                "is_significant": 1 if sig else 0,
                "significance_direction": direction,
                "sample_completion_rate": round(min(1.0, rng.uniform(0.72, 1.06)), 4),
                "guardrail_alert": (1 if (role == "护栏指标" and rl < -0.02
                                          and rng.random() < 0.5) else 0),
                "analysis_method": _weighted(rng, [("Z检验", 0.34), ("t检验", 0.20),
                                                   ("卡方检验", 0.14), ("CUPED", 0.16),
                                                   ("曼-惠特尼U检验", 0.08),
                                                   ("自助法Bootstrap", 0.05),
                                                   ("贝叶斯A", 0.03)]),
                "is_multiple_correction": 1 if len(picks) > 4 else 0,
                "data_quality_flag": _weighted(rng, [("正常", 0.90), ("样本不足", 0.04),
                                                     ("埋点缺失", 0.03),
                                                     ("分流异常SRM", 0.02),
                                                     ("实验期外数据", 0.01)]),
                "calc_time": datetime.combine(
                    exp["_start"] + timedelta(days=rng.randint(8, 61)),
                    datetime.min.time()).replace(hour=rng.randint(1, 9)),
                "_exp": exp["experiment_id"],
            })
    return rows


# ======================================================================
# 12. 缺陷事实表（PDT25）
# 缺陷要能挂到"哪个版本的发布引入、哪个版本修复"，也需要落到功能点上。
# ======================================================================
BUG_TYPES = [("崩溃闪退", 0.14), ("功能错误", 0.24), ("界面样式", 0.11),
             ("性能问题", 0.10), ("数据错误", 0.09), ("接口异常", 0.10),
             ("兼容性问题", 0.08), ("交互体验", 0.07), ("文案错误", 0.05),
             ("安全问题", 0.02)]
SEVERITY = [("一般P2", 0.42), ("轻微P3", 0.28), ("严重P1", 0.19),
            ("建议P4", 0.08), ("致命P0", 0.03)]
PRIORITY_BY_SEV = {"致命P0": [("紧急", 0.90), ("高", 0.10)],
                   "严重P1": [("紧急", 0.42), ("高", 0.48), ("中", 0.10)],
                   "一般P2": [("高", 0.34), ("中", 0.52), ("低", 0.14)],
                   "轻微P3": [("中", 0.40), ("低", 0.54), ("高", 0.06)],
                   "建议P4": [("低", 0.86), ("中", 0.14)]}
FOUND_STAGE = [("系统测试", 0.26), ("回归测试", 0.18), ("开发自测", 0.15),
               ("提测冒烟", 0.12), ("线上生产", 0.11), ("灰度验证", 0.07),
               ("用户反馈", 0.07), ("设计阶段", 0.02), ("需求评审", 0.02)]
REPRODUCE = [("必现", 0.44), ("高概率(>50%)", 0.28), ("偶现(10%-50%)", 0.21),
             ("极低(<10%)", 0.06), ("无法复现", 0.01)]
BUG_STATUS = [("已关闭", 0.56), ("已验证", 0.12), ("待验证", 0.10),
              ("修复中", 0.09), ("已确认", 0.05), ("已重开", 0.03),
              ("新建", 0.02), ("已挂起", 0.02), ("非缺陷", 0.01)]
ROOT_CAUSE = [("编码错误", 0.28), ("需求理解偏差", 0.14), ("边界未处理", 0.12),
              ("测试遗漏", 0.10), ("设计缺陷", 0.09), ("配置错误", 0.08),
              ("依赖变更", 0.06), ("数据问题", 0.05), ("环境差异", 0.04),
              ("第三方故障", 0.04)]


def build_bugs(products, modules, requirements, releases, features, employees, rng):
    """~4000 行。按产品活跃度分配，线上缺陷要标 is_online_bug / is_escaped。"""
    owners = [e for e in employees if e["_org"]["func_tag"] in ("tech", "product")]
    if not owners:
        owners = employees
    rel_by_pid, feat_by_pid, req_by_pid, mod_by_pid = {}, {}, {}, {}
    for r in releases:
        rel_by_pid.setdefault(r["product_id"], []).append(r)
    for f in features:
        feat_by_pid.setdefault(f["product_id"], []).append(f)
    for q in requirements:
        req_by_pid.setdefault(q["product_id"], []).append(q)
    for m in modules:
        mod_by_pid.setdefault(m["product_id"], []).append(m)
    rows = []
    seq = K.Seq("BUG", 8)
    for p in products:
        n = rng.randint(120, 320)
        rels = rel_by_pid.get(p["product_id"], [])
        feats = feat_by_pid.get(p["product_id"], [])
        reqs = req_by_pid.get(p["product_id"], [])
        mods = mod_by_pid.get(p["product_id"], [])
        for _ in range(n):
            btype = _weighted(rng, BUG_TYPES)
            sev = _weighted(rng, SEVERITY)
            prio = _weighted(rng, PRIORITY_BY_SEV[sev])
            stage = _weighted(rng, FOUND_STAGE)
            is_online = stage in ("线上生产", "用户反馈", "灰度验证")
            found = K.rand_date(rng, p["_launch"], C.REF_DATE - timedelta(days=1))
            plat = rng.choice(p["_platforms"]) if p["_platforms"] else "Web"
            if plat not in ("iOS", "Android", "Web", "H5", "微信小程序",
                            "支付宝小程序", "抖音小程序", "PC客户端"):
                plat = rng.choice(["服务端", "开放API"])
            bstat = _weighted(rng, BUG_STATUS)
            fix_t, close_t = "", ""
            fix_hours = ""
            if bstat in ("待验证", "已验证", "已关闭", "已重开"):
                fix_hours = round(rng.uniform(0.6, 96.0), 2)
                fix_t = datetime.combine(
                    min(C.REF_DATE, found + timedelta(days=rng.randint(0, 14))),
                    datetime.min.time()).replace(hour=rng.randint(9, 21))
                if bstat == "已关闭":
                    close_t = fix_t + timedelta(hours=rng.uniform(2, 96))
                    if close_t.date() > C.REF_DATE:
                        close_t = datetime.combine(C.REF_DATE,
                                                   datetime.min.time()).replace(hour=22)
            reopen_n = 0
            if bstat == "已重开":
                reopen_n = rng.randint(1, 2)
            rel = rng.choice(rels) if rels else None
            rows.append({
                "bug_id": seq.next(),
                "bug_title": _bug_title(rng, btype, feats),
                "product_id": p["product_id"],
                "bug_type": btype,
                "severity": sev,
                "priority": prio,
                "found_stage": stage,
                "found_platform": plat,
                "reproduce_rate": _weighted(rng, REPRODUCE),
                "bug_status": bstat,
                "found_time": datetime.combine(found, datetime.min.time()).replace(
                    hour=rng.randint(9, 22), minute=rng.randint(0, 59)),
                "is_reopened": 1 if reopen_n else 0,
                "module_id": (rng.choice(mods)["module_id"] if mods else ""),
                "requirement_id": (rng.choice(reqs)["requirement_id"]
                                   if reqs and rng.random() < 0.42 else ""),
                "release_id": (rel["release_id"] if rel and rng.random() < 0.55 else ""),
                "fix_version_id": (rel.get("product_version_id", "")
                                   if rel and bstat in ("已验证", "已关闭") else ""),
                "inject_version_id": (rel.get("product_version_id", "")
                                      if rel and is_online else ""),
                "fix_time": fix_t,
                "close_time": close_t,
                "fix_duration_hours": fix_hours,
                "root_cause": _weighted(rng, ROOT_CAUSE),
                "is_online_bug": 1 if is_online else 0,
                "is_escaped": 1 if (is_online and rng.random() < 0.72) else 0,
                "duplicate_of": "",
                "owner_emp_id": rng.choice(owners)["emp_id"],
                "reporter_emp_id": rng.choice(owners)["emp_id"],
                "reopen_count": reopen_n,
                "_pid": p["product_id"],
                "_date": found,
            })
    return rows


BUG_TITLE_NOUN = {
    "崩溃闪退": ["进入页面闪退", "后台唤起后白屏", "长列表滚动卡死", "低内存设备崩溃"],
    "功能错误": ["提交后状态未刷新", "批量操作只生效第一条", "筛选条件被重置",
                 "排序结果与预期不一致"],
    "界面样式": ["按钮与文案错位", "深色模式下文字不可见", "列表间距异常",
                 "弹窗在窄屏被截断"],
    "性能问题": ["首屏加载超时", "列表滚动掉帧", "图片加载无占位", "接口串行拉取过慢"],
    "数据错误": ["统计口径少算一档", "导出行与页面不一致", "金额小数位丢失",
                 "时间区间跨月错误"],
    "接口异常": ["批量接口返回 500", "鉴权过期未刷新", "重复提交产生脏数据",
                 "分页参数越界"],
    "兼容性问题": ["旧版本系统兼容异常", "特定机型输入框遮挡", "小程序分包加载失败",
                   "PC 端缩放后布局错乱"],
    "交互体验": ["返回后丢失滚动位置", "二次确认缺失易误删", "加载态无反馈",
                 "键盘弹起遮挡提交按钮"],
    "文案错误": ["提示语与实际规则不符", "多语言文案未翻译", "单位缺少货币符号",
                 "错误码无对应说明"],
    "安全问题": ["越权可查他人数据", "日志明文打印手机号", "兑换码可被枚举",
                 "上传接口未校验类型"],
}


def _bug_title(rng, btype, feats):
    noun = rng.choice(BUG_TITLE_NOUN.get(btype, ["功能异常"]))
    if feats and rng.random() < 0.55:
        return f"{rng.choice(feats)['feature_name']}：{noun}"
    return noun


# ======================================================================
# 13. 线上故障（PDT26）
# 故障是"已经被用户感知"的级别，量少、影响面大、必须关联 SLO 与恢复时长。
# ======================================================================
INCIDENT_TYPE = [("服务不可用", 0.24), ("性能劣化", 0.20), ("依赖故障", 0.14),
                 ("容量不足", 0.10), ("数据错乱", 0.08), ("配置错误", 0.07),
                 ("第三方故障", 0.06), ("机房与网络故障", 0.05),
                 ("安全事件", 0.04), ("资损", 0.02)]
DETECT = [("监控告警", 0.52), ("用户投诉", 0.20), ("客服工单", 0.12),
          ("内部上报", 0.08), ("自动化巡检", 0.05), ("舆情监测", 0.02),
          ("合作方通知", 0.01)]
ROOT_CAUSE_CAT = [("代码缺陷", 0.26), ("变更引入", 0.20), ("容量不足", 0.12),
                  ("依赖超时", 0.10), ("配置错误", 0.09), ("数据库故障", 0.08),
                  ("缓存击穿", 0.05), ("网络与机房", 0.04),
                  ("第三方服务", 0.03), ("人为误操作", 0.02),
                  ("攻击与安全", 0.01)]
INCIDENT_LEVEL = [("P2(部分功能受影响)", 0.46), ("P3(轻微影响可容忍)", 0.28),
                  ("P1(核心功能不可用)", 0.21), ("P0(核心功能全站不可用)", 0.05)]


def build_incidents(products, slos, releases, employees, rng):
    """~120 条。P0/P1 一定要有 SLO 违约与对外公告。"""
    owners = [e for e in employees if e["_org"]["func_tag"] in ("tech", "product")]
    if not owners:
        owners = employees
    slo_by_pid, rel_by_pid = {}, {}
    for s in slos:
        slo_by_pid.setdefault(s["product_id"], []).append(s)
    for r in releases:
        rel_by_pid.setdefault(r["product_id"], []).append(r)
    rows = []
    seq = K.Seq("INC", 10)
    per_prod = max(2, int(120 / max(1, len(products))))
    for p in products:
        for _ in range(rng.randint(max(1, per_prod - 3), per_prod + 4)):
            level = _weighted(rng, INCIDENT_LEVEL)
            itype = _weighted(rng, INCIDENT_TYPE)
            detect = _weighted(rng, DETECT)
            start = K.rand_date(rng, p["_launch"], C.REF_DATE - timedelta(days=1))
            sev_rank = int(level[1])
            impact = {"P0": rng.randint(30, 240), "P1": rng.randint(20, 180),
                      "P2": rng.randint(10, 90), "P3": rng.randint(5, 45)}[level[:2]]
            mttd = {"P0": rng.randint(1, 6), "P1": rng.randint(2, 12),
                    "P2": rng.randint(5, 30), "P3": rng.randint(10, 60)}[level[:2]]
            mttr = impact
            st = _weighted(rng, [("已关闭", 0.62), ("已复盘", 0.18), ("已恢复", 0.12),
                                 ("处理中", 0.05), ("已发现", 0.03)])
            rec = ""
            if st in ("已恢复", "已复盘", "已关闭"):
                rec = (datetime.combine(start, datetime.min.time())
                       .replace(hour=rng.randint(0, 23))
                       + timedelta(minutes=impact))
                if rec.date() > C.REF_DATE:
                    rec = datetime.combine(C.REF_DATE,
                                           datetime.min.time()).replace(hour=23)
            review = ""
            if st in ("已复盘", "已关闭"):
                rd = (rec.date() if not isinstance(rec, str) else start)
                rd = _clampd(rd + timedelta(days=rng.randint(1, 10)),
                             C.FOUNDED, C.REF_DATE)
                review = rd
            dau = _dau_of(p, (p["_platforms"] or ["Web"])[0], start)
            affected = int(dau * rng.uniform(0.05, 0.85))
            sl = rng.choice(slo_by_pid.get(p["product_id"], []) or [None])
            rel = rng.choice(rel_by_pid.get(p["product_id"], []) or [None])
            breached = 1 if (level[:2] in ("P0", "P1") or
                             rng.random() < 0.28) else 0
            rows.append({
                "incident_id": seq.next(),
                "incident_title": _incident_title(rng, itype),
                "incident_level": level,
                "product_id": p["product_id"],
                "incident_type": itype,
                "detect_method": detect,
                "start_time": (datetime.combine(start, datetime.min.time())
                               .replace(hour=rng.randint(0, 23),
                                        minute=rng.randint(0, 59))),
                "incident_status": st,
                "module_id": "",
                "slo_id": sl["slo_id"] if sl else "",
                "alert_time": (datetime.combine(start, datetime.min.time())
                               .replace(hour=rng.randint(0, 23))
                               + timedelta(minutes=mttd)),
                "response_time": (datetime.combine(start, datetime.min.time())
                                  .replace(hour=rng.randint(0, 23))
                                  + timedelta(minutes=mttd + rng.randint(1, 20))),
                "recover_time": rec,
                "affected_user_count": affected,
                "affected_user_ratio": round(affected / max(dau, 1), 4),
                "impact_minutes": impact,
                "failed_request_count": int(affected * rng.uniform(1.2, 8.0)),
                "loss_amount": round(affected * rng.uniform(0.01, 1.6), 2),
                "mttd_minutes": mttd,
                "mttr_minutes": mttr,
                "is_slo_breached": breached,
                "root_cause_category": _weighted(rng, ROOT_CAUSE_CAT),
                "root_cause_desc": f"{_weighted(rng, ROOT_CAUSE_CAT)}导致{itype}，已补充告警与容量水位",
                "action_item_count": rng.randint(2, 9),
                "action_done_rate": round(rng.uniform(0.55, 1.0), 4),
                "is_public_notice": 1 if level[:2] in ("P0", "P1") else 0,
                "commander_emp_id": rng.choice(owners)["emp_id"],
                "review_date": review,
                "release_id": rel["release_id"] if rel else "",
                "_pid": p["product_id"],
                "_date": start,
            })
    return rows


INCIDENT_NOUN = {
    "服务不可用": ["核心接口大面积超时", "登录服务不可用", "支付链路中断"],
    "性能劣化": ["首页 P99 劣化", "查询接口平均耗时翻倍", "报表生成超时"],
    "依赖故障": ["上游鉴权服务故障", "短信通道故障", "对象存储不可用"],
    "容量不足": ["数据库连接池耗尽", "消息队列堆积", "带宽打满"],
    "数据错乱": ["订单状态机错乱", "统计口径重复计数", "缓存与库不一致"],
    "配置错误": ["网关路由配置错误", "限流阈值配错", "灰度白名单误配"],
    "第三方故障": ["第三方风控接口不可用", "支付渠道回调丢失", "CDN 节点异常"],
    "机房与网络故障": ["机房出口抖动", "跨可用区延迟升高", "DNS 解析异常"],
    "安全事件": ["疑似撞库攻击", "接口被爬取", "越权访问告警"],
    "资损": ["优惠券可重复核销", "退款重复入账", "价格配置错误导致低价成交"],
}


def _incident_title(rng, itype):
    return rng.choice(INCIDENT_NOUN.get(itype, ["线上异常"]))


# ======================================================================
# 14. 可用性与错误预算日快照（PDT27）
# 反推口径：budget_consumed_minutes = (1 - availability) × 1440，
# 且按 slo_id 累计不超过 PDT12 的 error_budget_minutes。
# ======================================================================
DATA_SOURCES = [("APM探针", 0.42), ("网关日志", 0.28), ("云监控", 0.18),
                ("业务埋点", 0.08), ("合成拨测", 0.04)]


def build_slo_snapshots(slos, releases, incidents, rng):
    """~3000 行。每个 SLO 取最近 100 天，可用性与预算消耗严格互算。"""
    rel_by_pid, inc_by_slo = {}, {}
    for r in releases:
        rel_by_pid.setdefault(r["product_id"], []).append(r)
    for i in incidents:
        if i.get("slo_id"):
            inc_by_slo.setdefault(i["slo_id"], []).append(i)
    rows = []
    days = [C.REF_DATE - timedelta(days=i) for i in range(100)]
    for slo in slos:
        target = float(slo["slo_target"] or 0.999)
        sample = K.pick_many(rng, [(d, 1.0) for d in days], 100)
        budget_total = float(slo["error_budget_minutes"] or 43.2)
        # 燃尽率的分母是「窗口内每日应消耗的预算」，窗口天数从 SLO 自己取
        win_days = max(1.0, SLO_WINDOW_MINUTES.get(
            slo.get("slo_window"), 10080) / 1440.0)
        consumed_acc = 0.0
        rels = rel_by_pid.get(slo["product_id"], [])
        for day in sorted(sample):
            # 大部分时间达标，偶发掉档；掉档日与故障表日期对齐
            unavail_min = 0.0
            if consumed_acc > budget_total * rng.uniform(0.55, 0.95):
                unavail_min = rng.uniform(2.0, 40.0)
            elif rng.random() < 0.06:
                unavail_min = rng.uniform(0.5, 18.0)
            avail = round(max(0.90, 1.0 - unavail_min / 1440.0), 6)
            consumed = round((1.0 - avail) * 1440.0, 2)
            consumed_acc += consumed
            total_req = rng.randint(20000, 900000)
            fail_req = int(total_req * (1.0 - avail) * rng.uniform(0.6, 1.0))
            ok_req = total_req - fail_req
            is_rel_day = 1 if any(
                abs((r["_date"] - day).days) <= 1 for r in rels) else 0
            inc_cnt = len([i for i in inc_by_slo.get(slo["slo_id"], [])
                           if i["_date"] == day])
            rows.append({
                "slo_snapshot_id": f"{slo['slo_id']}_{day.strftime('%Y%m%d')}",
                "snapshot_date": day,
                "slo_id": slo["slo_id"],
                "product_id": slo["product_id"],
                "service_name": slo["service_name"],
                "total_request_count": total_req,
                "success_request_count": ok_req,
                "failed_request_count": fail_req,
                "availability": avail,
                "is_compliant": 1 if avail >= target else 0,
                "budget_consumed_minutes": consumed,
                "budget_remaining_minutes": round(
                    max(0.0, budget_total - consumed_acc), 2),
                # 字典口径：当日消耗预算 ÷ (error_budget_minutes ÷ 窗口天数)。
                # 1.0 = 按名义速率刚好在窗口内耗尽预算；>1 = 加速燃尽（告警）。
                # 原实现除以 budget_total/100 再 min(1.0) 封顶，把加速燃尽压掉了。
                "budget_burn_rate": round(
                    consumed / max(budget_total / win_days, 0.01), 4),
                "latency_p50": round(rng.uniform(18.0, 220.0), 2),
                "latency_p95": round(rng.uniform(120.0, 1400.0), 2),
                "latency_p99": round(rng.uniform(300.0, 4200.0), 2),
                "error_rate": round(1.0 - avail, 6),
                "is_release_day": is_rel_day,
                "incident_count": inc_cnt,
                "release_count": sum(
                    1 for r in rels if abs((r["_date"] - day).days) <= 1),
                "sample_coverage": round(rng.uniform(0.94, 0.9999), 4),
                "data_source": _weighted(rng, DATA_SOURCES),
                "remark": "" if avail >= target else "低于目标，已在周会跟进",
                "_slo": slo["slo_id"],
                "_pid": slo["product_id"],
            })
    return rows


# ======================================================================
# 15. 内容审核记录（PDT28）
# 审核是内容型产品的成本中心：命中率、机审置信度、申诉结果要能形成闭环。
# ======================================================================
CONTENT_TYPES = [("评论", 0.30), ("图文帖", 0.22), ("短视频", 0.16), ("用户昵称", 0.09),
                 ("头像", 0.07), ("私信", 0.06), ("弹幕", 0.04), ("商品标题", 0.03),
                 ("商品详情", 0.02), ("长视频", 0.007), ("直播", 0.003)]
AUDIT_STAGE = [("机器初审", 0.62), ("机器复审", 0.16), ("人工初审", 0.12),
               ("人工复审", 0.06), ("申诉复核", 0.03), ("监管抽查", 0.01)]
AUDIT_METHOD = [("纯机器审核", 0.54), ("机器+人工", 0.22), ("纯人工审核", 0.11),
                ("用户举报触发", 0.08), ("监管指令触发", 0.05)]
AUDIT_STATUS = [("通过", 0.68), ("拒绝", 0.14), ("转人工", 0.09), ("审核中", 0.04),
                ("待审核", 0.02), ("已下架", 0.02), ("已删除", 0.01)]
DISPOSAL = [("放行", 0.66), ("降权", 0.10), ("拦截不入库", 0.08), ("仅自己可见", 0.06),
            ("删除", 0.05), ("封禁账号7天", 0.03), ("封禁账号永久", 0.015),
            ("移交执法", 0.005)]


def build_content_audits(products, tags, employees, rng):
    """~2000 行。只给有内容形态的产品生成，命中标签要真实存在于 PDT13。"""
    content_pids = [p for p in products
                    if p["_kind"] in ("community", "life", "member", "messaging",
                                      "ads", "im", "pay")]
    if not content_pids:
        content_pids = products
    tag_pool = [t for t in tags if t["risk_level"] in ("高风险", "违禁", "中风险")]
    if not tag_pool:
        tag_pool = tags
    owners = [e for e in employees if e["_org"]["func_tag"] in ("ops", "content")]
    if not owners:
        owners = employees
    rows = []
    seq = K.Seq("CA", 12)
    per_prod = max(40, int(2000 / max(1, len(content_pids))))
    for p in content_pids:
        for _ in range(rng.randint(per_prod - 30, per_prod + 40)):
            st = _weighted(rng, AUDIT_STATUS)
            ctype = _weighted(rng, CONTENT_TYPES)
            stage = _weighted(rng, AUDIT_STAGE)
            manual = 1 if stage in ("人工初审", "人工复审", "申诉复核") else 0
            appealed = 1 if (st in ("拒绝", "已下架") and rng.random() < 0.22) else 0
            start_d = K.rand_date(rng, p["_launch"], C.REF_DATE - timedelta(days=1))
            start = datetime.combine(start_d, datetime.min.time()).replace(
                hour=rng.randint(0, 23), minute=rng.randint(0, 59),
                second=rng.randint(0, 59))
            dur = round(rng.uniform(0.02, 120.0), 2)
            end = ""
            if st in ("通过", "拒绝", "转人工", "已下架"):
                end = start + timedelta(seconds=dur * rng.uniform(1.0, 3.0))
                if end.date() > C.REF_DATE:
                    end = datetime.combine(C.REF_DATE,
                                           datetime.min.time()).replace(hour=23)
            disp = _weighted(rng, DISPOSAL)
            if st == "通过":
                disp = "放行"
            elif st in ("拒绝", "已下架") and disp == "放行":
                disp = "拦截不入库"
            tag = rng.choice(tag_pool)
            rows.append({
                "content_audit_id": seq.next(),
                "content_id": f"C{ctype[:2]}{rng.randint(1000000, 9999999)}",
                "content_type": ctype,
                "product_id": p["product_id"],
                "audit_stage": stage,
                "audit_method": _weighted(rng, AUDIT_METHOD),
                "audit_start_time": start,
                "audit_status": st,
                "audit_end_time": end,
                "disposal_action": disp,
                "is_manual_review": manual,
                "is_appealed": appealed,
                "manual_conclusion": ("" if not manual else
                                      _weighted(rng, [("确认违规", 0.62),
                                                      ("误判放行", 0.24),
                                                      ("降级处理", 0.14)])),
                "appeal_result": ("" if not appealed else
                                  _weighted(rng, [("维持原判", 0.56),
                                                  ("撤销处罚", 0.22),
                                                  ("部分撤销", 0.15),
                                                  ("升级复核", 0.07)])),
                "hit_rule_count": rng.randint(1, 5),
                "content_tag_id": tag["content_tag_id"],
                "machine_confidence": round(rng.uniform(0.55, 0.998), 4),
                "audit_duration_sec": dur,
                "auditor_emp_id": rng.choice(owners)["emp_id"],
                "user_id": (f"CU{rng.randint(10000000, 99999999)}" if p["_consumer"]
                            else f"BU{rng.randint(10000000, 99999999)}"),
                "is_minor_content": 1 if rng.random() < 0.03 else 0,
                "is_regulatory_report": 1 if (stage == "监管抽查"
                                              or rng.random() < 0.01) else 0,
                "_pid": p["product_id"],
                "_date": start_d,
            })
    return rows


# ======================================================================
# 装配入口
# ======================================================================
def register_product(tables, ctx):
    """产品域入口：按依赖顺序生成 29 张表并登记。

    依赖顺序是有意义的：页面元素要挂到功能点上才能回填 entry_page_element_id，
    埋点方案要引用已生成的事件才能回填 events.tracking_plan_id，
    灰度批次挂在发布单上，实验分流/指标结果要汇总回实验表，
    可用性快照要能反推 SLO 的错误预算。
    """
    rng = ctx["rng"]
    nodes = ctx["nodes"]
    employees = ctx["employees"]
    projects = ctx.get("projects", [])

    lines = build_product_lines(nodes, employees, rng)
    R.put(tables, "PDT01", lines)

    products = build_products(lines, projects, employees, rng)
    versions = build_versions(products, rng)
    modules = build_modules(products, employees, rng)
    features = build_features(products, modules, versions, employees, rng)
    events = build_events(products, modules, versions, employees, rng)
    properties = build_properties(events, rng)
    metrics = build_metrics(products, events, employees, rng)
    requirements = build_requirements(products, modules, versions, projects,
                                      employees, rng)
    releases = build_releases(products, versions, requirements, employees, rng)
    experiments = build_experiments(products, features, metrics, requirements,
                                    employees, rng)

    # ---- 页面与元素：挂 PDT02 产品 / PDT03 模块 / PDT04 功能点 ----
    pages = build_pages(products, modules, features, events, employees, rng)
    # 功能点的入口元素 = 同产品下某个已上线页面（一个入口只能有一个页面）
    page_by_pid = {}
    for pg in pages:
        if pg["node_type"] == "页面" and pg["element_status"] == "已上线":
            page_by_pid.setdefault(pg["product_id"], []).append(pg)
    for f in features:
        cands = page_by_pid.get(f["product_id"], [])
        f["entry_page_element_id"] = (rng.choice(cands)["page_element_id"]
                                      if cands else "")

    # ---- 埋点方案：引用 PDT06 事件，回填事件的 tracking_plan_id ----
    plans = build_tracking_plans(products, requirements, versions, events,
                                 employees, rng)

    # ---- 用户分层 / 服务等级目标 / 内容标签 / 需求评审 ----
    segments = build_segments(products, employees, rng)
    slos = build_slos(products, modules, employees, rng)
    tags = build_content_tags(products, employees, rng)
    reviews = build_reviews(requirements, employees, rng)

    # ---- 使用汇总 → 回填功能表与版本表 ----
    usage = build_feature_usage(products, features, versions, rng)
    uv_30d, pen_acc = {}, {}
    for u in usage:
        if u["stat_date"] >= date(2026, 10, 1):
            uv_30d[u["feature_id"]] = uv_30d.get(u["feature_id"], 0) + u["_uv"]
            pen_acc.setdefault(u["feature_id"], []).append(u["_pen"])
    for f in features:
        # 30 日 UV 有重复用户，不能把日 UV 直接相加，按 0.62 折算
        f["usage_uv_30d"] = int(uv_30d.get(f["feature_id"], 0) * 0.62)
        pens = pen_acc.get(f["feature_id"], [])
        f["penetration_rate_30d"] = round(sum(pens) / len(pens), 4) if pens else 0.0
    R.put(tables, "PDT04", features)

    # 版本安装用户数 ≈ 该版本最近 30 日使用汇总的 UV 汇总
    ver_uv = {}
    for u in usage:
        ver_uv[u["product_version_id"]] = ver_uv.get(u["product_version_id"], 0) + u["_uv"]
    prod_last_ver = {}
    for v in versions:
        prod_last_ver[v["product_id"]] = v["product_version_id"]
    for v in versions:
        v["install_user_count"] = int(ver_uv.get(v["product_version_id"], 0) * 3.4)
    for p in products:
        last = [v for v in versions if v["product_id"] == p["product_id"]
                and v["_plat"] in (p["_platforms"][:2])]
        total_install = sum(v["install_user_count"] for v in versions
                            if v["product_id"] == p["product_id"])
        for v in versions:
            if v["product_id"] == p["product_id"]:
                v["version_penetration_rate"] = round(
                    v["install_user_count"] / total_install, 4) if total_install else 0.0
        # 当前版本号取最新已发布版本
        rel = [v for v in versions if v["product_id"] == p["product_id"]
               and v["version_status"] in ("已发布", "灰度中")]
        p["current_version_no"] = rel[-1]["version_no"] if rel else ""
    R.put(tables, "PDT05", versions)

    # ---- 需求数回填版本 ----
    req_cnt = {}
    for r in requirements:
        if r["product_version_id"]:
            req_cnt[r["product_version_id"]] = req_cnt.get(
                r["product_version_id"], 0) + 1
    for v in versions:
        v["requirement_count"] = req_cnt.get(v["product_version_id"], 0)
        v["bug_fix_count"] = max(0, int(v["requirement_count"] * rng.uniform(0.1, 0.7)))

    R.put(tables, "PDT02", products)
    R.put(tables, "PDT03", modules)
    R.put(tables, "PDT06", events)
    R.put(tables, "PDT07", properties)
    R.put(tables, "PDT10", metrics)
    R.put(tables, "PDT14", requirements)
    R.put(tables, "PDT16", releases)

    # ---- 灰度批次：挂 PDT16 发布单，ratio 严格递增 ----
    gray_batches = build_gray_batches(releases, products, rng)
    R.put(tables, "PDT08", pages)
    R.put(tables, "PDT09", plans)
    R.put(tables, "PDT11", segments)
    R.put(tables, "PDT12", slos)
    R.put(tables, "PDT13", tags)
    R.put(tables, "PDT15", reviews)
    R.put(tables, "PDT17", gray_batches)

    # ---- 埋点明细（依赖事件字典与实验）----
    logs = build_event_log(products, events, versions, experiments, rng)
    # 回填事件字典的日均上报量（样本按 6.5 倍放大，明细是抽样）
    vol = {}
    for lg in logs:
        vol[lg["_event_id"]] = vol.get(lg["_event_id"], 0) + 1
    stage_days = 73.0
    for e in events:
        e["daily_report_volume"] = int(vol.get(e["event_id"], 0) / stage_days * 6.5)
    R.put(tables, "PDT18", logs)
    R.put(tables, "PDT19", usage)
    R.put(tables, "PDT22", experiments)

    # ---- 日汇总：增长 / 漏斗，与 PDT19 共用 _dau_of 口径 ----
    growth = build_growth_daily(products, metrics, rng)
    funnels = build_funnel_daily(products, events, rng)

    # ---- 实验分流与指标结果：能汇总回 PDT22 ----
    assignments = build_ab_assignments(experiments, rng)
    ab_results = build_ab_results(experiments, metrics, rng)
    # 实验表回填"实际入组单元数"，与分析样本对齐
    asg_cnt = {}
    for a in assignments:
        if a["is_analysis_sample"] == 1:
            asg_cnt.setdefault(a["experiment_id"], {})
            k = a["_group"]
            asg_cnt[a["experiment_id"]][k] = asg_cnt[a["experiment_id"]].get(k, 0) + 1
    for exp in experiments:
        exp["_assigned_groups"] = len(asg_cnt.get(exp["experiment_id"], {}))

    # ---- 缺陷 / 故障 / 可用性快照 / 内容审核 ----
    bugs = build_bugs(products, modules, requirements, releases, features,
                      employees, rng)
    incidents = build_incidents(products, slos, releases, employees, rng)
    snapshots = build_slo_snapshots(slos, releases, incidents, rng)
    audits = build_content_audits(products, tags, employees, rng)

    # 版本回填缺陷数（bug_fix_count 由真实缺陷反算，不再拍脑袋）
    bug_cnt = {}
    for b in bugs:
        if b["fix_version_id"]:
            bug_cnt[b["fix_version_id"]] = bug_cnt.get(b["fix_version_id"], 0) + 1

    R.put(tables, "PDT20", growth)
    R.put(tables, "PDT21", funnels)
    R.put(tables, "PDT23", assignments)
    R.put(tables, "PDT25", bugs)
    R.put(tables, "PDT24", ab_results)
    R.put(tables, "PDT26", incidents)
    R.put(tables, "PDT27", snapshots)
    R.put(tables, "PDT28", audits)
    R.put(tables, "PDT29", build_revenue(products, rng))

    # 供下游（财务/战略域）复用的内部句柄
    ctx["product_lines"] = lines
    ctx["products"] = products
    ctx["product_versions"] = versions
    ctx["product_features"] = features
    ctx["tracking_events"] = events
    ctx["product_requirements"] = requirements
    ctx["product_releases"] = releases
    ctx["ab_experiments"] = experiments
    ctx["product_usage"] = usage
    ctx["product_pages"] = pages
    ctx["tracking_plans"] = plans
    ctx["user_segments"] = segments
    ctx["product_slos"] = slos
    ctx["content_tags"] = tags
    ctx["requirement_reviews"] = reviews
    ctx["gray_batches"] = gray_batches
    ctx["product_growth"] = growth
    ctx["product_funnels"] = funnels
    ctx["ab_assignments"] = assignments
    ctx["ab_results"] = ab_results
    ctx["product_bugs"] = bugs
    ctx["product_incidents"] = incidents
    ctx["slo_snapshots"] = snapshots
    ctx["content_audits"] = audits
