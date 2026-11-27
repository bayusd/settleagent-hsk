import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";

export type PaymentStatus =
  | "payment-required"
  | "payment-submitted"
  | "payment-verified"
  | "payment-processing"
  | "payment-included"
  | "payment-safe"
  | "payment-finalized"
  | "payment-failed";

export interface PaymentRecord {
  content_id: string; // cart_mandate_id (ID1)
  payment_request_id: string; // ID2
  request_id: string; // ID5
  flow_id: string; // ID3
  app_key: string;
  product_amount: string;
  order_amount: string;
  pay_amount: string;
  usd_product_amount: string;
  usd_additional_amount: string;
  usd_amount: string;
  usd_amount_rate: string;
  usd_pay_amount: string;
  token: string;
  token_address: string;
  payer_address: string;
  to_pay_address: string;
  chain: string;
  network: string;
  extra_protocol: string;
  base_fee: string;
  network_fee: string;
  gas_fee: string;
  gas_fee_amount: string;
  gas_fee_advanced: boolean;
  gas_limit: number;
  status: PaymentStatus;
  status_reason: string;
  tx_signature: string;
  receipt_tx_hash: string;
  deadline_time: string;
  created_at: string;
  updated_at: string;
  broadcast_at: string;
  included_at: string;
  completed_at: string;
  cart_mandate: unknown;
  merchant_authorization: string;
  history: { status: PaymentStatus; at: string; note?: string }[];
}

const file = path.join(config.dataDir, "flows.json");

export function loadAll(): PaymentRecord[] {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as PaymentRecord[];
  } catch {
    return [];
  }
}

export function saveAll(records: PaymentRecord[]): void {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(records, null, 2));
}

export function upsert(rec: PaymentRecord): void {
  const all = loadAll();
  const i = all.findIndex((r) => r.flow_id === rec.flow_id);
  if (i >= 0) all[i] = rec;
  else all.push(rec);
  saveAll(all);
}

export function findByFlow(flowId: string): PaymentRecord | undefined {
  return loadAll().find((r) => r.flow_id === flowId);
}

export function findByPaymentRequest(id: string): PaymentRecord | undefined {
  return loadAll().find((r) => r.payment_request_id === id);
}

export function findByCart(id: string): PaymentRecord[] {
  return loadAll().filter((r) => r.content_id === id);
}

export function touch(rec: PaymentRecord, status: PaymentStatus, note?: string): void {
  rec.status = status;
  rec.updated_at = new Date().toISOString();
  rec.history.push({ status, at: rec.updated_at, note });
  upsert(rec);
}
