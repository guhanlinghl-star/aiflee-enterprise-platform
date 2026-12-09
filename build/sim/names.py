# -*- coding: utf-8 -*-
"""中文姓名生成：姓氏按人口占比加权，名字在"首字池 x 尾字池"上组合。

要点：中文双字名有位置偏好——"涵/轩/宇/琪"几乎只出现在第二个字，
"志/建/文/雅"多出现在第一个字。按首字池、尾字池分别取字，
组合出来的名字才不会像随机拼字（避免"万萍慧""程璐月"这类）。
"""
import random

# 姓氏 + 粗略人口权重（万分比，仅取前 ~150 个，覆盖 95% 人口）
SURNAMES = [
    ("王", 715), ("李", 693), ("张", 684), ("刘", 511), ("陈", 466),
    ("杨", 370), ("黄", 344), ("赵", 292), ("吴", 283), ("周", 273),
    ("徐", 202), ("孙", 194), ("马", 191), ("朱", 181), ("胡", 168),
    ("郭", 163), ("何", 141), ("林", 142), ("高", 133), ("罗", 132),
    ("郑", 118), ("梁", 110), ("谢", 105), ("宋", 102), ("唐", 101),
    ("许", 96), ("邓", 92), ("冯", 91), ("韩", 88), ("曹", 84),
    ("彭", 82), ("曾", 78), ("田", 76), ("董", 74), ("袁", 72),
    ("潘", 70), ("蔡", 69), ("蒋", 68), ("余", 66), ("杜", 62),
    ("程", 61), ("苏", 60), ("魏", 59), ("叶", 58), ("吕", 57),
    ("丁", 56), ("任", 55), ("沈", 54), ("姚", 53), ("卢", 52),
    ("姜", 51), ("崔", 50), ("钟", 49), ("谭", 48), ("陆", 47),
    ("汪", 46), ("范", 45), ("金", 44), ("石", 43), ("廖", 42),
    ("贾", 41), ("夏", 40), ("韦", 39), ("付", 38), ("方", 37),
    ("邹", 36), ("熊", 35), ("白", 34), ("孟", 33), ("秦", 32),
    ("邱", 31), ("侯", 30), ("江", 30), ("尹", 29), ("薛", 29),
    ("闫", 28), ("段", 28), ("雷", 27), ("龙", 27), ("黎", 26),
    ("史", 26), ("陶", 25), ("贺", 25), ("毛", 24), ("郝", 24),
    ("顾", 23), ("龚", 23), ("邵", 22), ("万", 22), ("钱", 21),
    ("严", 21), ("覃", 21), ("武", 20), ("戴", 20), ("莫", 19),
    ("孔", 19), ("向", 19), ("汤", 18), ("常", 18), ("温", 17),
    ("康", 17), ("施", 17), ("文", 16), ("牛", 16), ("樊", 15),
    ("葛", 15), ("邢", 14), ("安", 14), ("齐", 14), ("易", 13),
    ("乔", 13), ("伍", 13), ("庞", 12), ("颜", 12), ("倪", 12),
    ("庄", 11), ("聂", 11), ("章", 11), ("鲁", 10), ("岳", 10),
    ("翟", 10), ("殷", 9), ("詹", 9), ("申", 9), ("欧", 9),
    ("柏", 8), ("牟", 8), ("卜", 8), ("苗", 8), ("盛", 8),
    ("曲", 7), ("翁", 7), ("冉", 7), ("骆", 7), ("蓝", 7),
    ("游", 6), ("辛", 6), ("靳", 6), ("管", 6), ("柴", 6),
    ("蒙", 5), ("鲍", 5), ("华", 5), ("喻", 5), ("祁", 5),
    ("蒲", 5), ("房", 4), ("滕", 4), ("屈", 4), ("饶", 4),
    ("解", 4), ("祝", 4), ("甘", 4), ("应", 4), ("储", 3),
    ("粟", 3), ("闵", 3), ("闻", 3), ("边", 3), ("谷", 3),
    ("车", 3), ("凤", 2), ("荆", 2), ("都", 2), ("麦", 2),
    ("寿", 2), ("通", 2), ("奎", 2), ("逯", 2), ("郜", 2),
]

# ---- 男名：首字池（多为动词性/辈分字）x 尾字池（多为形容字）----
MALE_FIRST = (
    "志建文俊家永海晓大子嘉天宇浩一振兴立德宏光宗承思远益鑫旭世学绍新跃长忠"
    "铁树林松玉庆启培传万祖云平"
)
MALE_LAST = (
    "强军伟刚勇明华国成平斌杰涛峰轩宇辉豪铭诚哲熙乐远航鹏辰泽宁然楠洲山青阳"
    "生森柏林亮图康胜福东波民昌锋智雄毅"
)

# ---- 女名：首字池（多为形容字）x 尾字池（多为柔和字）----
FEMALE_FIRST = (
    "雅静淑丽秀美艳丽娟敏慧巧文彩月菊兰凤洁梅琳素云莲英红玉雪春香珠丹"
    "蓉慧婷妍嘉思语欣宁念安清初南青微曼婉"
)
FEMALE_LAST = (
    "婷静丽娟燕艳霞玲萍梅琳雪莹颖倩怡欣悦嘉慧雅琪莉薇媛妍瑶璇茜蕾洁璐彤菲萱"
    "涵宁雯倩婵琬璐玥瑶煊"
)

NEUTRAL_LAST = "平宁安静和乐怡然若希文思远知非行舟"

# 单字名池（约 8% 的员工，真实且好记）
SINGLE_M = "峰涛磊军强伟杰明辉刚毅俊斌凯翔睿哲晨皓泽楠航锐博远"
SINGLE_F = "芳娜敏静丽娟燕艳霞玲萍红梅琳雪莹颖倩婷怡欣悦嘉慧雅琪薇媛妍"


def _weighted_choice(rng, pairs):
    total = sum(w for _, w in pairs)
    r = rng.random() * total
    acc = 0.0
    for name, w in pairs:
        acc += w
        if r <= acc:
            return name
    return pairs[-1][0]


class NameGenerator:
    """生成不重复的中文姓名（2 字 / 3 字混合，以 3 字为主）。"""

    def __init__(self, seed):
        self.rng = random.Random(seed)
        self.used = set()

    def generate(self, gender):
        rng = self.rng
        # 主线：加权姓 + 首尾池组合，最多试 300 次
        for _ in range(300):
            surname = _weighted_choice(rng, SURNAMES)
            r = rng.random()
            if r < 0.06:
                # 单字名
                given = rng.choice(SINGLE_M if gender == "男" else SINGLE_F)
            elif gender == "男":
                given = rng.choice(MALE_FIRST) + rng.choice(MALE_LAST)
            else:
                given = rng.choice(FEMALE_FIRST) + rng.choice(FEMALE_LAST)
            full = surname + given
            if full not in self.used:
                self.used.add(full)
                return full
        # 兜底：全组合穷举，必然成功
        pool_a = MALE_FIRST + FEMALE_FIRST
        pool_b = MALE_LAST + FEMALE_LAST + NEUTRAL_LAST
        for s, _ in SURNAMES:
            for a in pool_a:
                for b in pool_b:
                    full = s + a + b
                    if full not in self.used:
                        self.used.add(full)
                        return full
        raise RuntimeError("姓名池耗尽")


# ---- 英文名 ----
# 中国互联网公司里，技术/产品/涉外岗位常起英文名（开会、Slack、邮件都用），
# 行政/财务等职能岗位用得少。这里按 Pinyin 首字母给一个不撞车的英文名池。
EN_MALE = [
    "Kevin", "Jason", "Eric", "Allen", "Leo", "Ryan", "Tony", "Bruce", "Aaron",
    "Felix", "Hugo", "Ivan", "Jack", "Kris", "Louis", "Marco", "Neil", "Oscar",
    "Peter", "Ray", "Sam", "Tiger", "Victor", "Wilson", "Zack", "Adam", "Ben",
    "Colin", "Dylan", "Evan", "Frank", "Gavin", "Henry", "Ian", "Jerry", "Ken",
]
EN_FEMALE = [
    "Amy", "Bella", "Cindy", "Daisy", "Elena", "Fiona", "Grace", "Helen", "Iris",
    "Judy", "Kelly", "Lily", "Mandy", "Nancy", "Olivia", "Penny", "Queenie",
    "Rachel", "Sophie", "Tina", "Uma", "Vivian", "Wendy", "Yvonne", "Zoe",
    "Alice", "Bonnie", "Cathy", "Doris", "Elsa", "Faye", "Gina", "Hedy",
    "Ivy", "Jessie", "Karen", "Lucy", "Mia", "Nina", "Phoebe",
]


def english_name(pinyin_surname, gender, rng):
    """给一个英文名：Kevin Zhang 这种「名 + 姓拼音」形式。"""
    pool = EN_MALE if gender == "男" else EN_FEMALE
    given = rng.choice(pool)
    surname = pinyin_surname.capitalize() if pinyin_surname else "Li"
    return f"{given} {surname}"
