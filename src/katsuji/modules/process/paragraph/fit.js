// The planner and the live correction solve the same bounded scale.
// Only chosen lines need an array of per-gap adjustments.
export const alignmentTolerance = 1 / 64;
export const spaceStretch = 3 / 4;
export const punctStretch = spaceStretch / 2;

export function basis(gap, compress) {
  if (gap.spaceWeight) return gap.spaceWeight;
  if (compress) return gap.shrink;
  return gap.type === 'punct' ? gap.stretch / spaceStretch : gap.stretch;
}

export function growth(gap, em) {
  const w = gap.spaceWeight;
  if (w) return Math.max(3.25 * w, Math.min(5 * w, (gap.spaceEm ?? em) - w));
  return gap.type === 'punct' ? 2 * basis(gap, false) : gap.stretch;
}

export function capacities(gaps, em) {
  let stretch = 0, shrink = 0, grow = 0, hanWeight = 0;
  for (const gap of gaps) {
    stretch += gap.stretch;
    shrink += gap.shrink;
    grow += growth(gap, em);
    hanWeight += gap.hanWeight || 0;
  }
  return { gaps, stretch, shrink, grow, hanWeight };
}

export function shortfallCost(gap, em) {
  return gap ? gap + em / 8 : 0;
}

// Solve sum(min(limit, weight * scale)) = amount. Only sort when a
// boundary actually binds. Each saturated gap leaves the active set once.
function scaleFor(gaps, amount, compress, em) {
  if (!amount) return 0;
  let weight = 0, first = Infinity;
  const cap = g => compress ? g.shrink : growth(g, em);
  for (const g of gaps) {
    const limit = cap(g);
    if (!limit) continue;
    const w = basis(g, compress);
    weight += w;
    first = Math.min(first, limit / w);
  }
  if (!weight) return 0;
  if (amount <= first * weight) return amount / weight;
  const active = gaps.filter(g => cap(g) > 0);
  const threshold = g => cap(g) / basis(g, compress);
  active.sort((a, b) => threshold(a) - threshold(b));
  for (const g of active) {
    if (amount <= threshold(g) * weight) return amount / weight;
    amount -= cap(g);
    weight -= basis(g, compress);
  }
  return threshold(active.at(-1));
}

function share(g, rate, em) {
  if (rate < 0) return g.shrink ? -Math.min(g.shrink, -rate * basis(g, true)) : 0;
  return Math.min(growth(g, em), rate * basis(g, false));
}

export function fitLine(target, width, available, terminal, allowOverflow, em, allowHan = false) {
  const { gaps, stretch, shrink, grow } = available;
  const hanWeight = allowHan && !terminal ? available.hanWeight : 0;
  const delta = target - width;
  if (!allowOverflow && delta < -shrink - alignmentTolerance) return null;
  // Leave an unfillable short line at natural spacing.
  const expand = !terminal && (delta <= grow + alignmentTolerance || hanWeight > 0);
  const ordinary = delta < 0 ? Math.max(delta, -shrink) : expand ? Math.min(delta, grow) : 0;
  const hanAdjustment = hanWeight ? Math.max(0, delta - ordinary) : 0;
  const hanShare = hanWeight ? hanAdjustment / hanWeight : 0;
  const adjustment = ordinary + hanAdjustment;
  const residual = delta - adjustment;
  const error = Math.abs(terminal ? Math.min(0, residual) : residual);
  const gap = error <= alignmentTolerance ? 0 : error;
  const rate = Math.sign(ordinary) * scaleFor(gaps, Math.abs(ordinary), ordinary < 0, em);
  let deformation = 0, excess = 0;
  if (rate) for (const g of gaps) {
    const change = share(g, rate, em);
    if (!change) continue;
    const w = basis(g, rate < 0);
    deformation += change * change / w;
    if (g.spaceWeight) excess += Math.max(0, change - spaceStretch * w, -change - w / 4);
  }
  const cost = (shortfallCost(gap, em) + excess + deformation / 8 + hanAdjustment) / em +
    (hanShare / em) ** 2;
  return { stretch, shrink, residual, gap, cost, adjustment, hanAdjustment, rate, hanShare, em };
}

export function distribute(gaps, rates) {
  const { rate, hanShare, em, ...fit } = rates;
  let scriptAdjustment = 0, punctReserve = 0, spaceReserve = 0, wideSpace = 0, tightSpace = 0;
  const shares = gaps.map(g => {
    const change = share(g, rate, em) + hanShare * (g.hanWeight || 0);
    if (g.type === 'script') scriptAdjustment += change;
    // Historical diagnostics only. These thresholds never select a rate.
    if (g.type === 'punct') punctReserve += Math.max(0, change - 2 * g.stretch);
    if (g.spaceWeight) {
      spaceReserve += Math.max(0, change - 3 * g.spaceWeight);
      wideSpace += Math.max(0, change - 3.25 * g.spaceWeight);
      tightSpace += Math.max(0, -change - g.spaceWeight / 4);
    }
    return change;
  });
  return { ...fit, scriptAdjustment, shares, punctReserve, spaceReserve, wideSpace, tightSpace };
}

export function scoreLine(target, { width, gaps }, terminal, allowOverflow = false, em = 16, allowHan = false) {
  const rates = fitLine(target, width, capacities(gaps, em), terminal, allowOverflow, em, allowHan);
  return rates && distribute(gaps, rates);
}
