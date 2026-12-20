export type BillingCycle = 'monthly' | 'yearly' | 'onetime' | 'custom';

export interface PlanCostMetrics {
  effectivePrice: number;
  monthlyEquivalent: number | null;
  pricePerGb: number | null;
  pricePerGbDisplay: string;
  cycleLabel: string;
  trafficDisplay: string;
}

export function getCycleLabel(cycle: BillingCycle): string {
  switch (cycle) {
    case 'monthly':
      return '月付';
    case 'yearly':
      return '年付';
    case 'onetime':
      return '一次性不限时';
    case 'custom':
      return '定制家宽';
  }
}

/**
 * 统一计费核算模块：
 * - 月付：每 GB 成本 = 应付金额 ÷ 月度流量
 * - 年付：折合月均 = 年付金额 ÷ 12；每 GB 成本 = 年付金额 ÷ 全年累计可用流量（仅在明确每30天刷新时按12周期计算）
 * - 一次性：每 GB 成本 = 一次性金额 ÷ 总流量
 * - 未知流量不参与每 GB 单价计算
 */
export function calculatePlanMetrics(input: {
  price: number;
  discountedPrice?: number | null;
  cycle: BillingCycle;
  trafficGb?: number | null;
  annualRefreshCycles?: number | null;
  multiplier?: number;
}): PlanCostMetrics {
  const effectivePrice =
    typeof input.discountedPrice === 'number' && input.discountedPrice > 0
      ? input.discountedPrice
      : input.price;
  const multiplier = input.multiplier && input.multiplier > 0 ? input.multiplier : 1;

  let monthlyEquivalent: number | null = null;
  let pricePerGb: number | null = null;

  if (input.cycle === 'monthly') {
    monthlyEquivalent = effectivePrice;
    if (input.trafficGb && input.trafficGb > 0) {
      const usableGb = input.trafficGb / multiplier;
      pricePerGb = effectivePrice / usableGb;
    }
  } else if (input.cycle === 'yearly') {
    monthlyEquivalent = effectivePrice / 12;
    if (input.trafficGb && input.trafficGb > 0 && input.annualRefreshCycles && input.annualRefreshCycles > 0) {
      const totalUsableGb = (input.trafficGb * input.annualRefreshCycles) / multiplier;
      pricePerGb = effectivePrice / totalUsableGb;
    }
  } else if (input.cycle === 'onetime' || input.cycle === 'custom') {
    monthlyEquivalent = null;
    if (input.trafficGb && input.trafficGb > 0) {
      const usableGb = input.trafficGb / multiplier;
      pricePerGb = effectivePrice / usableGb;
    }
  }

  const trafficDisplay =
    input.trafficGb && input.trafficGb > 0
      ? input.cycle === 'yearly'
        ? `${input.trafficGb}GB/月`
        : input.cycle === 'onetime'
          ? `${input.trafficGb}GB 总流量`
          : `${input.trafficGb}GB`
      : '以官网为准';

  return {
    effectivePrice,
    monthlyEquivalent,
    pricePerGb,
    pricePerGbDisplay: pricePerGb !== null ? `¥${pricePerGb.toFixed(3)}/GB` : '以官网核算为准',
    cycleLabel: getCycleLabel(input.cycle),
    trafficDisplay,
  };
}

export function formatYuan(value: number): string {
  return Number.isInteger(value) ? `¥${value}` : `¥${value.toFixed(2)}`;
}
