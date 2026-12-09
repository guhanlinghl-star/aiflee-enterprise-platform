// 品牌脱敏：前端只展示「某互联网公司/某互联网科技」，不出现具体虚构品牌名。
// 用法：maskDeep(obj) 递归替换所有字符串；maskBrand(str) 单字符串。
const MAP = [
  ['Yunqi DataSuite', 'DataSuite'],
  ['Yunqi Connect', 'Connect'],
  ['Yunqi Pay', 'Pay'],
  ['云启数据资产平台', '数据资产平台'],
  ['云启广告投放平台', '广告投放平台'],
  ['云启大模型平台', '大模型平台'],
  ['云启推荐引擎', '推荐引擎'],
  ['云启智能客服', '智能客服'],
  ['云启消息中台', '消息中台'],
  ['云启增长分析', '增长分析'],
  ['云启招聘官网', '招聘官网'],
  ['云启开放平台', '开放平台'],
  ['云启低代码', '低代码平台'],
  ['云启营销云', '营销云'],
  ['云启社区', '社区产品'],
  ['云启生活', '生活服务'],
  ['云启会员', '会员体系'],
  ['云启协作', '协作平台'],
  ['云启科技', '某互联网科技'],
  ['云启', '公司'],
];

export function maskBrand(s) {
  if (typeof s !== 'string' || (!s.includes('云启') && !s.includes('Yunqi'))) return s;
  let t = s;
  for (const [a, b] of MAP) if (t.includes(a)) t = t.split(a).join(b);
  return t;
}

export function maskDeep(v) {
  if (typeof v === 'string') return maskBrand(v);
  if (Array.isArray(v)) return v.map(maskDeep);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v)) o[k] = maskDeep(v[k]);
    return o;
  }
  return v;
}
