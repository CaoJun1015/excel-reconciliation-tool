/**
 * 对账模板推荐配置接口
 */
export interface RecommendedConfig {
  primaryKey: string;
  amountField: string;
  timeField: string;
  amountThreshold: number;
  timeToleranceDays: number;
}

/**
 * 对账模板接口
 */
export interface ReconciliationTemplate {
  id: string;
  name: string;
  description: string;
  recommendedConfig: RecommendedConfig;
}

/**
 * 内置对账模板数据
 *
 * 三个模板覆盖常见对账场景：
 * - ecommerce: 电商订单 vs 支付平台，允许小额误差和跨日容差
 * - bank: 银行流水对账，精确匹配零容差
 * - inventory: 进销存对账，适度容差覆盖手续费和物流周期
 */
export const TEMPLATES: ReconciliationTemplate[] = [
  {
    id: 'ecommerce',
    name: '电商对账',
    description: '订单表 vs 支付平台流水',
    recommendedConfig: {
      primaryKey: '订单号',
      amountField: '金额',
      timeField: '下单时间',
      amountThreshold: 0.01,
      timeToleranceDays: 1,
    },
  },
  {
    id: 'bank',
    name: '银行流水对账',
    description: '银行回款流水 vs 内部台账',
    recommendedConfig: {
      primaryKey: '流水号',
      amountField: '交易金额',
      timeField: '交易时间',
      amountThreshold: 0,
      timeToleranceDays: 0,
    },
  },
  {
    id: 'inventory',
    name: '进销存对账',
    description: '出库单据 vs 收款记录',
    recommendedConfig: {
      primaryKey: '单据编号',
      amountField: '金额',
      timeField: '单据日期',
      amountThreshold: 0.1,
      timeToleranceDays: 3,
    },
  },
];
