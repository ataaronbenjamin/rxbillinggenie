/**
 * Shared ROI engine for Rx Billing Genie + Rx MedMatch.
 *
 * Used by both the standalone /roi page and the homepage calculator so the two
 * can never disagree. Pure functions: no DOM, no side effects.
 *
 * Model (mirrors the agreed "how is the estimate calculated" definitions):
 *   time lost            = monthly rejections x minutes per rejection / 60
 *   staff time cost      = time lost x hourly staff cost
 *   recoverable staff $  = staff time cost x assumed time recovery %
 *   recoverable meds $   = annual purchase-cost value at risk x recoverable share %
 *   combined net value   = recoverable staff + recoverable meds - transfer costs - subscription
 *
 * Two ways to describe the time lost (input.mode):
 *   "rejections" (default) - rejections per day/week/month x minutes per rejection
 *   "hours"                - hours spent on billing per day/week/month, entered directly
 * Both reduce to the same monthly-hours figure, so everything downstream is shared.
 *
 * Daily frequency uses operating days per month; weekly uses 52/12. Annual
 * values are 12x monthly. An annual subscription is spread over 12 months for
 * comparison. The subscription is deducted once.
 */
(function (root) {
  "use strict";

  var PLANS = {
    standard_monthly: { label: "Standard team · $49.99/month", price: 49.99, cadence: "monthly" },
    standard_annual:  { label: "Standard team · $599.88/year", price: 599.88, cadence: "yearly" },
    custom:           { label: "Group / association / custom price", price: null, cadence: null }
  };

  function num(v, fallback) {
    var n = parseFloat(v);
    return isFinite(n) ? n : (fallback || 0);
  }

  function clampPct(v) {
    var n = num(v, 0);
    return n < 0 ? 0 : n > 100 ? 100 : n;
  }

  /** Any per-day / per-week / per-month quantity expressed per month. */
  function perMonth(value, frequency, operatingDays) {
    var v = num(value, 0);
    if (frequency === "day") return v * num(operatingDays, 30);
    if (frequency === "week") return v * (52 / 12);
    return v;
  }

  /** Rejections expressed per month, from whichever cadence was entered. */
  function monthlyRejections(rejections, frequency, operatingDays) {
    return perMonth(rejections, frequency, operatingDays);
  }

  /** Billing hours expressed per month, from whichever cadence was entered. */
  function monthlyHours(hours, frequency, operatingDays) {
    return perMonth(hours, frequency, operatingDays);
  }

  function modeOf(input) {
    return input && input.mode === "hours" ? "hours" : "rejections";
  }

  function compute(input) {
    var mode      = modeOf(input);
    var minutes   = num(input.minutes, 0);
    var hourly    = num(input.hourly, 0);
    var recovery  = clampPct(input.recoveryPct) / 100;
    var teamSize  = Math.max(1, num(input.teamSize, 1));

    // Rejection count is only known in "rejections" mode.
    var rejMonthly   = mode === "hours" ? null : monthlyRejections(input.rejections, input.frequency, input.days);
    var hoursMonthly = mode === "hours"
      ? monthlyHours(input.hours, input.frequency, input.days)
      : (rejMonthly * minutes) / 60;
    var staffCostMonthly = hoursMonthly * hourly;
    var staffValueMonthly = staffCostMonthly * recovery;
    var staffValueAnnual  = staffValueMonthly * 12;

    // Rx MedMatch side. Nothing is assumed until the pharmacy enters its own numbers.
    var wasteAnnual    = Math.max(0, num(input.wasteAnnual, 0));
    var medShare       = clampPct(input.medRecoveryPct) / 100;
    var medValueAnnual = wasteAnnual * medShare;
    var transferAnnual = Math.max(0, num(input.transferAnnual, 0));
    var medNetAnnual   = medValueAnnual - transferAnnual;

    // Subscription, normalised to both cadences.
    var price   = Math.max(0, num(input.price, 0));
    var subAnnual  = input.cadence === "yearly" ? price : price * 12;
    var subMonthly = subAnnual / 12;

    var netAnnual  = staffValueAnnual + medValueAnnual - transferAnnual - subAnnual;
    var netMonthly = netAnnual / 12;

    // Break-even: raw staff minutes per month needed to cover what the
    // medication side has not already covered.
    var remainingMonthly = Math.max(0, subMonthly + (transferAnnual / 12) - (medValueAnnual / 12));
    var costPerMinute = hourly / 60;
    var breakEvenMinutes = costPerMinute > 0 ? remainingMonthly / costPerMinute : null;
    var perRejectionMinutes = minutes * recovery;
    var breakEvenRejections = (mode === "rejections" && breakEvenMinutes !== null && perRejectionMinutes > 0)
      ? Math.ceil(breakEvenMinutes / perRejectionMinutes)
      : null;
    // Hours mode equivalent: billing hours per month needed so that, at the
    // assumed recovery %, the recovered time covers the break-even minutes.
    var breakEvenHours = (mode === "hours" && breakEvenMinutes !== null && recovery > 0)
      ? breakEvenMinutes / recovery / 60
      : null;

    // Return on modelled costs: net value against what the pharmacy actually outlays.
    var modelledCostMonthly = subMonthly + (transferAnnual / 12);
    var combinedRoi = modelledCostMonthly > 0
      ? (netMonthly / modelledCostMonthly) * 100
      : null;

    return {
      mode: mode,
      rejectionsMonthly: rejMonthly,
      hoursLostMonthly: hoursMonthly,
      hoursLostAnnual: hoursMonthly * 12,
      staffCostMonthly: staffCostMonthly,
      staffCostAnnual: staffCostMonthly * 12,
      recoveredHoursMonthly: hoursMonthly * recovery,
      recoveredHoursAnnual: hoursMonthly * recovery * 12,
      staffValueMonthly: staffValueMonthly,
      staffValueAnnual: staffValueAnnual,
      medValueMonthly: medValueAnnual / 12,
      medValueAnnual: medValueAnnual,
      transferMonthly: transferAnnual / 12,
      transferAnnual: transferAnnual,
      medNetMonthly: medNetAnnual / 12,
      medNetAnnual: medNetAnnual,
      subscriptionMonthly: subMonthly,
      subscriptionAnnual: subAnnual,
      netMonthly: netMonthly,
      netAnnual: netAnnual,
      aboveBreakEven: netAnnual > 0,
      combinedRoi: combinedRoi,
      remainingCostMonthly: remainingMonthly,
      breakEvenMinutes: breakEvenMinutes === null ? null : Math.round(breakEvenMinutes),
      breakEvenRejections: breakEvenRejections,
      breakEvenHours: breakEvenHours,
      costPerMemberMonthly: subMonthly / teamSize,
      costPerMemberAnnual: subAnnual / teamSize,
      costPerMemberDay: subAnnual / teamSize / 365
    };
  }

  /**
   * Estimate for ranges of inputs the pharmacy may only know roughly. Each range is
   * a Min and a Max (the same number in both when the exact value is known) and
   * every figure is computed at each end:
   *   input.hoursMin / hoursMax - billing hours per input.frequency ("hours" mode only)
   *   input.wasteMin / wasteMax - medication value at risk per year (either mode)
   * Net value, ROI and recovered time rise with both, so lo is the low end and hi the
   * high end of the estimate. (Break-even falls as medication value rises, so for
   * break-even figures hi is the smaller number.) When both Min and Max match,
   * lo and hi are the same result and isRange is false.
   */
  function computeRange(input) {
    var hoursMode = modeOf(input) === "hours";
    var hA = num(input.hoursMin, num(input.hours, 0)), hB = num(input.hoursMax, hA);
    var wA = num(input.wasteMin, num(input.wasteAnnual, 0)), wB = num(input.wasteMax, wA);
    var hLow = Math.min(hA, hB), hHigh = Math.max(hA, hB);
    var wLow = Math.min(wA, wB), wHigh = Math.max(wA, wB);
    var hoursRange = hoursMode && hLow !== hHigh;
    var wasteRange = wLow !== wHigh;
    var withValues = function (h, w) {
      var copy = {};
      Object.keys(input).forEach(function (k) { copy[k] = input[k]; });
      if (hoursMode) copy.hours = h;
      copy.wasteAnnual = w;
      return copy;
    };
    var lo = compute(withValues(hLow, wLow));
    var hi = (hoursRange || wasteRange) ? compute(withValues(hHigh, wHigh)) : lo;
    return { lo: lo, hi: hi, isRange: hoursRange || wasteRange, hoursRange: hoursRange, wasteRange: wasteRange };
  }

  function money(n, dp) {
    var d = dp === undefined ? 2 : dp;
    return "$" + (isFinite(n) ? n : 0).toLocaleString("en-CA", {
      minimumFractionDigits: d, maximumFractionDigits: d
    });
  }

  /**
   * Per-field validation. Returns a map of field -> message; empty means valid.
   * Mirrors the ranges agreed in the developer handoff.
   */
  var RULES = {
    teamSize:       [1, 1000, true,  "Enter a whole team size from 1 to 1,000."],
    rejections:     [0, 10000, false, "Enter a frequency from 0 to 10,000."],
    hoursMin:       [0, 10000, false, "Enter Min hours from 0 to 10,000."],
    hoursMax:       [0, 10000, false, "Enter Max hours from 0 to 10,000."],
    minutes:        [0, 1440, false, "Enter minutes from 0 to 1,440."],
    hourly:         [0, 10000, false, "Enter an hourly cost from $0 to $10,000."],
    days:           [1, 31, false, "Enter operating days from 1 to 31."],
    recoveryPct:    [0, 100, false, "Enter a recovery percentage from 0 to 100."],
    price:          [0, 1000000, false, "Enter a subscription price from $0 to $1,000,000."],
    wasteMin:       [0, 100000000, false, "Enter a Min inventory value from $0 to $100,000,000."],
    wasteMax:       [0, 100000000, false, "Enter a Max inventory value from $0 to $100,000,000."],
    medRecoveryPct: [0, 100, false, "Enter an estimated recovery percentage from 0 to 100."],
    transferAnnual: [0, 100000000, false, "Enter annual transfer costs from $0 to $100,000,000."]
  };

  // Fields that only apply to one way of describing the time lost.
  var MODE_ONLY = {
    rejections: ["hoursMin", "hoursMax"],   // skipped in "rejections" mode
    hours:      ["rejections", "minutes"]   // skipped in "hours" mode
  };

  function validate(values) {
    var errors = {};
    var skipped = MODE_ONLY[modeOf(values)];
    Object.keys(RULES).forEach(function (key) {
      if (skipped.indexOf(key) !== -1) return;
      var rule = RULES[key];
      var raw = values[key];
      var n = Number(raw);
      if (raw === "" || raw === null || raw === undefined || !isFinite(n) ||
          n < rule[0] || n > rule[1] || (rule[2] && n !== Math.round(n))) {
        errors[key] = rule[3];
      }
    });
    if (modeOf(values) === "hours" && !errors.hoursMin && !errors.hoursMax &&
        Number(values.hoursMin) > Number(values.hoursMax)) {
      errors.hoursMax = "Max must be at least the Min.";
    }
    if (!errors.wasteMin && !errors.wasteMax && Number(values.wasteMin) > Number(values.wasteMax)) {
      errors.wasteMax = "Max must be at least the Min.";
    }
    if (["day", "week", "month"].indexOf(values.frequency) === -1) {
      errors.frequency = "Choose a frequency.";
    }
    if (["monthly", "yearly"].indexOf(values.cadence) === -1) {
      errors.cadence = "Choose a payment period.";
    }
    return errors;
  }

  /**
   * CPhA workload context, valued at the pharmacy's own hourly rate.
   * Context only — never added to the pharmacy's own ROI.
   * Source: Canadian Pharmacists Association, 4 September 2025.
   */
  function workloadIllustration(hourly, monthlyFee) {
    var rate = num(hourly, 0);
    var fee = num(monthlyFee, 49.99);
    var fiveHoursMonth = 5 * 52 / 12;      // ≈ 21.7 h
    var fifteenHoursMonth = 15 * 52 / 12;  // = 65 h
    var fiveCostMonth = fiveHoursMonth * rate;
    return {
      fiveHoursMonth: fiveHoursMonth,
      fifteenHoursMonth: fifteenHoursMonth,
      fiveCostMonth: fiveCostMonth,
      fifteenCostMonth: fifteenHoursMonth * rate,
      feeShare: fiveCostMonth > 0 ? (fee / fiveCostMonth) * 100 : null
    };
  }

  /** Complimentary access runs until midnight America/Toronto on 1 Jan 2027. */
  function isFreeOfferOpen(date) {
    var d = date || new Date();
    var torontoDay = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit"
    }).format(d);
    return torontoDay < "2027-01-01";
  }

  root.RxROI = {
    PLANS: PLANS,
    compute: compute,
    computeRange: computeRange,
    validate: validate,
    workloadIllustration: workloadIllustration,
    isFreeOfferOpen: isFreeOfferOpen,
    money: money,
    monthlyRejections: monthlyRejections,
    monthlyHours: monthlyHours,
    DEFAULTS: {
      // Hours defaults (4.5 h/week = 19.5 h/month) equal the default rejection
      // scenario (3/day x 13 min x 30 days), so both modes open on the same result.
      mode: "rejections", hoursMin: 4.5, hoursMax: 4.5, hoursFrequency: "week",
      teamSize: 4, rejections: 3, frequency: "day", days: 30, minutes: 13,
      hourly: 35, recoveryPct: 50, price: 49.99, cadence: "monthly",
      wasteMin: 0, wasteMax: 0, medRecoveryPct: 0, transferAnnual: 0
    }
  };
})(typeof window !== "undefined" ? window : this);
