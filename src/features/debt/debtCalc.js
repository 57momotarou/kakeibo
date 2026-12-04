/**
 * features/debt/debtCalc.js
 * 借入・返済の計算（画面に依存しない純粋な関数だけ）
 * ※ 月単位の概算です。実際の利息は日割りで計算されるため、明細の金額とは少しずれます。
 */

export const MAX_MONTHS = 600; // 50年でシミュレーションを打ち切る

// 借入の種類
export const DEBT_KINDS = [
  { id: "loan",        label: "カードローン・キャッシング", icon: "🏧" },
  { id: "card",        label: "クレジットカード（リボ・分割）", icon: "💳" },
  { id: "scholarship", label: "奨学金", icon: "🎓" },
  { id: "car",         label: "自動車ローン", icon: "🚗" },
  { id: "house",       label: "住宅ローン", icon: "🏠" },
  { id: "family",      label: "家族・知人", icon: "👪" },
  { id: "other",       label: "その他", icon: "📄" },
];

export function kindOf(id) {
  return DEBT_KINDS.find(k => k.id === id) || DEBT_KINDS[DEBT_KINDS.length - 1];
}

/** 年利(%) → 月利 */
export function monthlyRate(annualPct) {
  return (Number(annualPct) || 0) / 100 / 12;
}

/** 今月かかる利息（概算） */
export function monthlyInterest(debt) {
  return Math.round((Number(debt.balance) || 0) * monthlyRate(debt.rate));
}

/**
 * 利息制限法の上限金利のチェック（お金を借りる契約が対象）
 * 上限：元本10万円未満 20%／100万円未満 18%／100万円以上 15%
 * 元本は今の残高以上のはずなので、残高から「少なくともこの上限」を判定する
 * @returns {string|null} 注意メッセージ
 */
export function rateWarning(debt) {
  const rate = Number(debt.rate) || 0;
  if (debt.kind === "card") return null; // ショッピングのリボ・分割は別の法律（割賦販売法）
  if (rate > 20) return "金利が年20%を超えています。利息制限法の上限を超えている可能性が高いので、専門家に相談してください。";
  if (debt.kind !== "loan") return null;
  const bal = Number(debt.balance) || 0;
  const cap = bal >= 1000000 ? 15 : bal >= 100000 ? 18 : 20;
  if (rate > cap) return `借入額によっては上限金利（${cap}%）を超えている可能性があります。契約書を確認するか、相談窓口で確認してください。`;
  return null;
}

/**
 * 1件をこのまま返し続けたら
 * @returns {{ months:number, interest:number, ok:boolean }}
 */
export function simulateOne(debt) {
  let bal = Number(debt.balance) || 0;
  const r   = monthlyRate(debt.rate);
  const pay = Number(debt.payment) || 0;
  if (bal <= 0) return { months: 0, interest: 0, ok: true };
  if (pay <= bal * r) return { months: Infinity, interest: Infinity, ok: false }; // 利息以下の返済では減らない
  let months = 0, interest = 0;
  while (bal > 0.5 && months < MAX_MONTHS) {
    const i = bal * r;
    interest += i;
    bal += i;
    bal -= Math.min(pay, bal);
    months++;
  }
  const ok = bal <= 0.5;
  return { months: ok ? months : Infinity, interest: ok ? Math.round(interest) : Infinity, ok };
}

/**
 * 全部の借入をまとめてシミュレーション
 * @param {Array} debts
 * @param {object} opt
 * @param {"none"|"avalanche"|"snowball"} opt.strategy
 *   none      … 今のまま（完済した分の返済額は使わない）
 *   avalanche … 雪崩式：金利が高い順に、上乗せ分と完済して浮いた分を集中
 *   snowball  … 雪だるま式：残高が少ない順に集中
 * @param {number} opt.extra - 毎月の上乗せ額
 * @returns {{ months:number, interest:number, ok:boolean, order:Array<{id,name,month}> }}
 */
export function simulatePlan(debts, { strategy = "none", extra = 0 } = {}) {
  const list = debts
    .filter(d => (Number(d.balance) || 0) > 0)
    .map(d => ({
      id: d.id, name: d.name,
      bal: Number(d.balance) || 0,
      r: monthlyRate(d.rate),
      rate: Number(d.rate) || 0,
      pay: Number(d.payment) || 0,
      done: false,
    }));
  if (list.length === 0) return { months: 0, interest: 0, ok: true, order: [] };

  const sorter = strategy === "avalanche"
    ? (a, b) => b.rate - a.rate || a.bal - b.bal
    : (a, b) => a.bal - b.bal || b.rate - a.rate;
  const totalPay = list.reduce((s, d) => s + d.pay, 0) + (Number(extra) || 0);

  let month = 0, interest = 0;
  const order = [];
  while (list.some(d => !d.done) && month < MAX_MONTHS) {
    month++;
    const active = list.filter(d => !d.done);

    // 1) 利息がつく
    active.forEach(d => {
      const i = d.bal * d.r;
      d.bal += i;
      interest += i;
    });

    // 2) 今月使えるお金
    let budget = strategy === "none"
      ? active.reduce((s, d) => s + d.pay, 0)
      : totalPay;

    // 3) それぞれ約定どおり返す
    active.forEach(d => {
      const p = Math.min(d.pay, d.bal, budget);
      d.bal -= p;
      budget -= p;
    });

    // 4) 残りを優先順に集中（雪崩式・雪だるま式のみ）
    if (strategy !== "none" && budget > 0) {
      active.filter(d => d.bal > 0.5).sort(sorter).forEach(d => {
        if (budget <= 0) return;
        const p = Math.min(budget, d.bal);
        d.bal -= p;
        budget -= p;
      });
    }

    // 5) 完済チェック
    active.forEach(d => {
      if (d.bal <= 0.5) {
        d.bal = 0;
        d.done = true;
        order.push({ id: d.id, name: d.name, month });
      }
    });
  }

  const ok = list.every(d => d.done);
  return { months: ok ? month : Infinity, interest: ok ? Math.round(interest) : Infinity, ok, order };
}

/**
 * 1回の返済を「利息」と「元本」に分ける（月単位の概算）
 * @returns {{ interest:number, principal:number, newBalance:number }}
 */
export function splitPayment(debt, amount) {
  const bal = Number(debt.balance) || 0;
  const interest  = Math.min(Math.round(bal * monthlyRate(debt.rate)), amount);
  const principal = Math.max(0, amount - interest);
  return { interest, principal, newBalance: Math.max(0, bal - principal) };
}
