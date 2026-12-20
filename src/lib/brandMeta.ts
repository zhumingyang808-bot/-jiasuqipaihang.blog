import type { BrandRecord } from '../data/brands';
import { calculatePlanMetrics, formatYuan } from './pricing';

export interface BrandEnhancedMeta {
  category: string;
  monogram: string;
  accent: string;
  trafficRange: string;
  priceSummary: string;
  cycleTags: string[];
  clientSummary: string;
  notSuitableFor: string[];
  prePurchaseChecklist: string[];
  faqs: { q: string; a: string }[];
}

const CATEGORY_MAP: Record<string, { category: string; monogram: string; accent: string }> = {
  kuaili: { category: 'IEPL/IPLC 专线旗舰', monogram: '快狸', accent: '#6DE5E0' },
  jilianyun: { category: '均衡月付 + 大包不限时', monogram: '极连', accent: '#C9CDD7' },
  guangnianti: { category: '轻量年付优选', monogram: '光年', accent: '#A78BFA' },
  dalaoyun: { category: '独立高速专线', monogram: '大佬', accent: '#8FA8FF' },
  guangsuyun: { category: '低价月付 + 永久包', monogram: '光速', accent: '#6DE5E0' },
  muguang: { category: '标准 20 元档月付', monogram: '暮光', accent: '#B8C0D4' },
  xingdaomeng: { category: '六年老牌企业专线', monogram: '星岛', accent: '#A78BFA' },
  zhuguangyun: { category: '超低单价月付', monogram: '逐光', accent: '#6DE5E0' },
  shandianshu: { category: '20 元内专线级', monogram: '闪鼠', accent: '#76E2C5' },
  weituyun: { category: '老牌 VLESS 三网优化', monogram: '唯兔', accent: '#C9CDD7' },
  feimao: { category: 'IEPL 专线小包', monogram: '飞猫', accent: '#A78BFA' },
  huanqiuti: { category: '高性价比轻量月付', monogram: '环球', accent: '#6DE5E0' },
  u1s1: { category: '不限时流量专享', monogram: 'U1', accent: '#8FA8FF' },
  shenxing: { category: '20 元内性价比月付', monogram: '神行', accent: '#C9CDD7' },
  yunjiexian: { category: '20 元内性价比月付', monogram: '云界', accent: '#6DE5E0' },
  edgenova: { category: '技术开发向月付', monogram: 'EN', accent: '#A78BFA' },
  ermaoyun: { category: '20 元宽裕流量档', monogram: '二猫', accent: '#C9CDD7' },
  quanqiuyun: { category: '均衡 20 元档月付', monogram: '全球', accent: '#6DE5E0' },
  lingdongyun: { category: '标准日常月付', monogram: '灵动', accent: '#8FA8FF' },
  kuajie: { category: '大配额中端月付', monogram: '跨界', accent: '#6DE5E0' },
  shanyue: { category: '进阶均衡月付', monogram: '闪跃', accent: '#A78BFA' },
  liulianyun: { category: '日常均衡月付', monogram: '榴莲', accent: '#C9CDD7' },
  yinxingren: { category: '隐私向均衡月付', monogram: '隐形', accent: '#8FA8FF' },
  weifeng: { category: '200GB 大流量入门', monogram: '微风', accent: '#6DE5E0' },
  sujie: { category: '进阶 150GB 月付', monogram: '速界', accent: '#A78BFA' },
  wuyoulianjie: { category: '省心日常月付', monogram: '无忧', accent: '#C9CDD7' },
  feiv: { category: '常规 150GB 月付', monogram: 'FV', accent: '#8FA8FF' },
  tiziyun: { category: '常规多端月付', monogram: 'LC', accent: '#C9CDD7' },
  langwang: { category: '中端稳定月付', monogram: 'WN', accent: '#A78BFA' },
  lingmao: { category: '轻量不限时备用', monogram: '灵猫', accent: '#6DE5E0' },
};

export function getBrandEnhancedMeta(brand: BrandRecord): BrandEnhancedMeta {
  const preset = CATEGORY_MAP[brand.slug] ?? {
    category: '网络加速服务',
    monogram: brand.shortName.slice(0, 2),
    accent: '#C9CDD7',
  };

  const gbs = brand.plans.map((p) => p.trafficGb).filter((v): v is number => typeof v === 'number' && v > 0);
  let trafficRange = '以官网面板为准';
  if (gbs.length === 1) trafficRange = `${gbs[0]}GB`;
  else if (gbs.length > 1) {
    const min = Math.min(...gbs);
    const max = Math.max(...gbs);
    trafficRange = min === max ? `${min}GB` : `${min}GB – ${max}GB`;
  }

  const cycleTags = Array.from(new Set(brand.plans.map((p) => calculatePlanMetrics(p).cycleLabel)));

  const priceSummary = brand.plans
    .slice(0, 2)
    .map((p) => {
      const m = calculatePlanMetrics(p);
      return `${m.cycleLabel} ${formatYuan(m.effectivePrice)}`;
    })
    .join(' / ');

  const clientSummary = brand.clients.slice(0, 3).join(' · ');

  const notSuitableFor: string[] = [];
  if (!brand.hasYearly) {
    notSuitableFor.push('仅寻找百元内年付一次性包年方案、不愿按月续费的用户（当前公开收录未含轻量年付档）。');
  }
  if (!brand.hasOnetime) {
    notSuitableFor.push('月消耗极低、只希望一次性购买永久不限时流量包作冷备用的用户。');
  }
  if (brand.entryMonthlyPrice !== null && brand.entryMonthlyPrice >= 24) {
    notSuitableFor.push('严格将月度预算压在 15–18 元以内的极致低价敏感型用户。');
  }
  if (notSuitableFor.length < 2) {
    notSuitableFor.push('需要国内网游专属 UDP 延迟优化的游戏加速器玩家（本站品牌均为跨境代理加速服务）。');
  }

  const prePurchaseChecklist: string[] = [
    `确认当前结算页显示的套餐周期与流量配额是否与本站核验记录（${brand.verifiedDate}）一致。`,
    brand.couponCode
      ? `在结算页输入专属优惠码 ${brand.couponCode}，核验当前所选套餐是否支持折扣叠加与实际应付金额。`
      : '确认官网当前是否有阶段性促销活动，并核对续费价格是否与首购一致。',
    '提前在常用设备安装对应开源客户端（如 Clash Verge Rev、Shadowrocket、sing-box 或 v2rayNG），并确认订阅格式兼容。',
    '查阅官网服务条款中的退款条件、设备并发限制与合理使用说明。',
  ];

  const primary = brand.plans[0];
  const primaryMetrics = calculatePlanMetrics(primary);
  const faqs = [
    {
      q: `${brand.name} 的入门套餐价格与每 GB 成本是多少？`,
      a: `${brand.name} 当前收录主打入门方案为“${primary.name}”，核验价格为 ${brand.entryPriceDisplay}，核验流量 ${primaryMetrics.trafficDisplay}，按统一公式核算每 GB 成本约为 ${primaryMetrics.pricePerGbDisplay}。`,
    },
    {
      q: `${brand.name} 有可用优惠码吗？`,
      a: brand.couponCode
        ? `当前核验收录的专属优惠码为 ${brand.couponCode}${brand.couponDiscountLabel ? `（${brand.couponDiscountLabel}）` : ''}，适用套餐范围与实付折后金额请以官网结算页面为准。`
        : `${brand.name} 当前收录为常规直购定价，暂无固定公开优惠码，具体活动以官网面板显示为准。`,
    },
    {
      q: `${brand.name} 支持哪些系统与客户端？`,
      a: `常规支持 ${brand.clients.join('、')} 等跨平台代理客户端，覆盖 Windows、macOS、iOS 与 Android 主流终端。`,
    },
  ];

  return {
    ...preset,
    trafficRange,
    priceSummary,
    cycleTags,
    clientSummary,
    notSuitableFor,
    prePurchaseChecklist,
    faqs,
  };
}
