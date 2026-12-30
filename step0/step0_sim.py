"""
Step 0 operating-characteristics simulator (independent re-build; replaces the prior sim.py).

What it models, per cohort, per day t = 0..89 after AdSense approval (day 0 = approval day):
  * US edge pageviews  PV_t = Poisson(organic_t + seeded_t)
      organic_t : ramps 0.4x -> 1.6x of its mean, log-AR(1) noise (sd 0.5, phi 0.6)
      seeded_t  : k posts/week; each post = a lognormal spike (sd spike_sigma) spread 60/30/10% over 3 days
                  'front' mode: 15 spikes in days 0-29 (news cohort: first 15 releases after approval)
  * value weight w_t    : seeded traffic of post j earns g_j x the organic RPM, g_j ~ lognormal(mean 1, sd g_sigma)
  * daily RPM factor m_t: exp(common AR(1) + idiosyncratic AR(1)) x weekday pattern x platform shocks
                  platform shock: Poisson(T/120) events, 2 days each, RPM x U(0.1, 0.5)  (cf. AdX bug, 14-15 Jan 2026)
  * earnings E_t        : mean  theta_base/1000 * PV_t * w_t * m_t, then payment noise:
        'imp'   (AdSense pays eCPM per impression since 2024): gamma with CV^2 = (e^{s_val^2}-1)/PV + e^{s_imp^2}/(a*PV)
        'click' (legacy per-click stress test, = prior sim's model): clicks ~ Poisson(mean/CPC), CPC lognormal(sd 1)
  theta_base is calibrated by a pilot run so that E[sum E]/E[sum PV]*1000 over days 0-59 = target true eRPM.

Rules evaluated
  SPEC  : FINAL_PLAN R3.13 as written. Day-14 required-PV calc (per-PV variance, 5 vs 3.5, one-sided a=.05, 80%),
          floor 10,000; judged at day 60, or first day 61-90 reaching the requirement, else day 90;
          7-day moving-block bootstrap (B resamples) percentile 95% CI; PASS LB>=5, FAIL UB<5, else INCONCLUSIVE;
          a cohort with <10,000 PV at day 90 is not judged (INCONCLUSIVE). Inconclusive at the end = not passed.
  ONESIDED35 : reject H0 theta<=3.5 at one-sided 5% (weekly batch-means, t_{K-1}, log scale), day 60 or 90.
  BAYES : weakly informative prior log theta ~ N(log 3, 1); t_{K-1} likelihood from weekly batch means (log scale).
          Looks at days 60, 67, 74, 81, 88; PASS if P(theta>=5)>=0.80 ; FAIL if P(theta>=5)<=0.10.
          Forced decision at day 90: PASS iff P(theta>=5)>=0.50 and P(theta>=3.5)>=0.90, else FAIL.
All assumptions are SPECULATIVE inputs, not measurements. Seeds are fixed and printed.
"""
import math, json, sys, time
import numpy as np

T = 90
Z95, Z80 = 1.6448536269514722, 0.8416212335729143
# Student t quantiles (standard tables) for df 1..13
T95 = {1:6.314,2:2.920,3:2.353,4:2.132,5:2.015,6:1.943,7:1.895,8:1.860,9:1.833,10:1.812,11:1.796,12:1.782,13:1.771}
T975 = {1:12.706,2:4.303,3:3.182,4:2.776,5:2.571,6:2.447,7:2.365,8:2.306,9:2.262,10:2.228,11:2.201,12:2.179,13:2.160}

def ar1(rng, R, sigma, phi):
    x = np.empty((R, T))
    if sigma == 0:
        x[:] = 0.0
        return x
    x[:, 0] = rng.normal(0, sigma, R)
    sd = sigma * math.sqrt(1 - phi * phi)
    for t in range(1, T):
        x[:, t] = phi * x[:, t - 1] + rng.normal(0, sd, R)
    return x

def traffic(rng, R, sc, total60):
    """Returns PV (R,T) ints and value weight w (R,T). total60 = expected PV in days 0-59."""
    seed_share = sc['seed_share']
    ramp = np.linspace(0.4, 1.6, T) if sc.get('mode', 'weekly') == 'weekly' else np.linspace(1.6, 0.4, T)
    org_level = total60 * (1 - seed_share) / ramp[:60].sum()
    org = org_level * ramp[None, :] * np.exp(ar1(rng, R, 0.5, 0.6) - 0.125)
    seed = np.zeros((R, T)); seed_val = np.zeros((R, T))
    prof = (0.6, 0.3, 0.1)
    ss = sc['spike_sigma']; gs = sc['g_sigma']
    if sc.get('mode', 'weekly') == 'weekly':
        k = sc['k']
        n_posts_60 = k * 60 / 7.0
        spike_mean = total60 * seed_share / n_posts_60
        starts = [(w * 7, 7) for w in range(13) for _ in range(k)]
    else:  # front-loaded: 15 release spikes in days 0-29
        spike_mean = total60 * seed_share / 15.0
        starts = [(0, 30)] * 15
    med = spike_mean / math.exp(ss * ss / 2)
    rows = np.arange(R)
    for (s0, width) in starts:
        day = s0 + rng.integers(0, width, R)
        size = med * np.exp(rng.normal(0, ss, R))
        g = np.exp(rng.normal(-gs * gs / 2, gs, R))
        for d, p in enumerate(prof):
            dd = day + d
            ok = dd < T
            seed[rows[ok], dd[ok]] += size[ok] * p
            seed_val[rows[ok], dd[ok]] += size[ok] * p * g[ok]
    lam = org + seed
    pv = rng.poisson(lam).astype(float)
    w = np.where(lam > 0, (org + seed_val) / np.maximum(lam, 1e-12), 1.0)
    return pv, w

def rpm_factor(rng, R, sc, common=None):
    if common is None:
        common = ar1(rng, R, sc['sig_c'], sc['phi'])
    idio = ar1(rng, R, sc['sig_u'], sc['phi'])
    dow = np.tile(np.array([1, 1, 1, 1, 1, 0.85, 0.85]), 13)[:T]
    dow = dow / dow.mean()
    m = np.exp(common + idio - (sc['sig_c'] ** 2 + sc['sig_u'] ** 2) / 2) * dow[None, :]
    return m

def shocks(rng, R, rate_days=120.0):
    s = np.ones((R, T))
    n = rng.poisson(T / rate_days, R)
    for i in np.where(n > 0)[0]:
        for _ in range(n[i]):
            st = rng.integers(0, T)
            s[i, st:st + 2] *= rng.uniform(0.1, 0.5)
    return s

def earnings(rng, mu, pv, sc):
    E = np.zeros_like(mu)
    pos = pv > 0
    if sc['pay'] == 'imp':
        cv2 = np.zeros_like(mu)
        cv2[pos] = (math.exp(sc['s_val'] ** 2) - 1) / pv[pos] + math.exp(sc['s_imp'] ** 2) / (sc['a'] * pv[pos])
        shape = 1.0 / cv2[pos]
        E[pos] = rng.gamma(shape, mu[pos] / shape)
    else:
        cpc = sc['cpc']; cv2c = math.exp(sc['s_cpc'] ** 2) - 1
        clicks = rng.poisson(mu / cpc)
        c = clicks > 0
        shape = clicks[c] / cv2c
        E[c] = rng.gamma(shape, cpc * cv2c)
    return E

def simulate(rng, R, sc, total60, theta, base_scale, common=None, shock=None):
    pv, w = traffic(rng, R, sc, total60)
    m = rpm_factor(rng, R, sc, common)
    if shock is None:
        shock = shocks(rng, R)
    mu = (theta * base_scale / 1000.0) * pv * w * m * shock
    E = earnings(rng, mu, pv, sc)
    return pv, E

def calibrate(sc, total60, seed=999, R=20000):
    """base_scale such that E[sum mu]/E[sum pv] over days 0-59 = theta/1000 (pilot, no payment noise)."""
    rng = np.random.default_rng(seed)
    pv, w = traffic(rng, R, sc, total60)
    m = rpm_factor(rng, R, sc)
    s = shocks(rng, R)
    num = (pv * w * m * s)[:, :60].sum(); den = pv[:, :60].sum()
    return den / num

# ---------- estimators ----------
def mbb_ci(E, P, n, B, rng, l=7):
    """7-day moving-block bootstrap percentile 95% CI of 1000*sum(E)/sum(P) over days [0,n)."""
    CE = np.concatenate([[0.0], np.cumsum(E[:n])]); CP = np.concatenate([[0.0], np.cumsum(P[:n])])
    nb_full = n // l; r = n - nb_full * l
    starts_max = n - l + 1
    idx = rng.integers(0, starts_max, size=(B, nb_full))
    te = (CE[idx + l] - CE[idx]).sum(1); tp = (CP[idx + l] - CP[idx]).sum(1)
    if r > 0:
        j = rng.integers(0, starts_max, size=B)
        te += CE[j + r] - CE[j]; tp += CP[j + r] - CP[j]
    est = 1000 * te / np.maximum(tp, 1e-9)
    return np.quantile(est, 0.025), np.quantile(est, 0.975)

def weekly_stats(E, P, n):
    """Vectorised over reps: returns rhat (per PV), se_log, K. Uses K=floor(n/7) full weeks, remainder joins last week."""
    K = n // 7
    Ew = E[:, :K * 7].reshape(E.shape[0], K, 7).sum(2)
    Pw = P[:, :K * 7].reshape(P.shape[0], K, 7).sum(2)
    if n > K * 7:
        Ew[:, -1] += E[:, K * 7:n].sum(1); Pw[:, -1] += P[:, K * 7:n].sum(1)
    SE_ = Ew.sum(1); SP = Pw.sum(1)
    r = SE_ / np.maximum(SP, 1e-9)
    d = Ew - r[:, None] * Pw
    var = (K / (K - 1)) * (d ** 2).sum(1) / np.maximum(SP, 1e-9) ** 2
    se_log = np.sqrt(var) / np.maximum(r, 1e-12)
    return r, se_log, K, SP

GRID = np.linspace(math.log(0.05), math.log(200.0), 3000)
def posterior_probs(r, se_log, K, prior_med=3.0, prior_sd=1.0):
    """P(theta>=5), P(theta>=3.5) under lognormal prior x t_{K-1} likelihood on log scale. Vectorised."""
    nu = K - 1
    lr = np.log(np.maximum(r * 1000, 1e-6))[:, None]
    s = np.maximum(se_log, 1e-6)[:, None]
    z = (lr - GRID[None, :]) / s
    loglik = -(nu + 1) / 2 * np.log1p(z * z / nu)
    logprior = -0.5 * ((GRID - math.log(prior_med)) / prior_sd) ** 2
    lp = loglik + logprior[None, :]
    lp -= lp.max(1, keepdims=True)
    p = np.exp(lp); p /= p.sum(1, keepdims=True)
    p5 = p[:, GRID >= math.log(5)].sum(1); p35 = p[:, GRID >= math.log(3.5)].sum(1)
    return p5, p35

# ---------- rules ----------
def rule_spec(pv, E, B, rng):
    R = pv.shape[0]
    out = np.empty(R, dtype=object); J = np.zeros(R, int); Nreq = np.zeros(R)
    cum = np.cumsum(pv, 1)
    cover = np.zeros(R, bool); lo_hi = np.zeros((R, 2))
    for i in range(R):
        P14 = pv[i, :14].sum()
        if P14 > 0:
            r14 = E[i, :14].sum() / P14
            v = ((E[i, :14] - r14 * pv[i, :14]) ** 2).sum() / P14
            nr = v * (Z95 + Z80) ** 2 / 0.0015 ** 2
        else:
            nr = float('inf')
        nr = max(nr, 10000.0); Nreq[i] = nr
        if cum[i, 59] >= nr:
            j = 60
        else:
            hit = np.where(cum[i, 60:90] >= nr)[0]
            j = 61 + hit[0] if hit.size else 90
        J[i] = j
        if cum[i, j - 1] < 10000:
            out[i] = 'I'; lo_hi[i] = (np.nan, np.nan); continue
        lo, hi = mbb_ci(E[i], pv[i], j, B, rng)
        lo_hi[i] = (lo, hi)
        out[i] = 'P' if lo >= 5 else ('F' if hi < 5 else 'I')
    return out, J, Nreq, lo_hi

def rule_onesided35(pv, E, n):
    r, se, K, SP = weekly_stats(E, pv, n)
    lb = r * 1000 * np.exp(-T95[K - 1] * se)
    return np.where(lb >= 3.5, 'P', 'F')

def rule_bayes(pv, E, looks=(60, 67, 74, 81, 88), final=90, pass_p=0.80, fail_p=0.10, fin_p=0.50, fin_floor=0.90):
    R = pv.shape[0]
    dec = np.array(['C'] * R, dtype=object); day = np.full(R, final)
    for n in looks:
        r, se, K, SP = weekly_stats(E, pv, n)
        p5, p35 = posterior_probs(r, se, K)
        und = dec == 'C'
        newp = und & (p5 >= pass_p); newf = und & (p5 <= fail_p)
        dec[newp] = 'P'; dec[newf] = 'F'; day[newp | newf] = n
    r, se, K, SP = weekly_stats(E, pv, final)
    p5, p35 = posterior_probs(r, se, K)
    und = dec == 'C'
    dec[und & (p5 >= fin_p) & (p35 >= fin_floor)] = 'P'
    dec[und & ~((p5 >= fin_p) & (p35 >= fin_floor))] = 'F'
    return dec, day

def coverage(pv, E, theta, n, B, rng, nrep=400):
    """Coverage of 95% MBB percentile CI and of the weekly batch-means t CI, fixed window n."""
    c_mbb = 0
    for i in range(nrep):
        lo, hi = mbb_ci(E[i], pv[i], n, B, rng)
        c_mbb += (lo <= theta <= hi)
    r, se, K, SP = weekly_stats(E[:nrep], pv[:nrep], n)
    lo = r * 1000 * np.exp(-T975[K - 1] * se); hi = r * 1000 * np.exp(T975[K - 1] * se)
    return c_mbb / nrep, float(((lo <= theta) & (theta <= hi)).mean())

# ---------- scenarios (all SPECULATIVE assumptions) ----------
SCEN = {
  'S1_imp_moderate': dict(pay='imp', s_val=1.0, s_imp=1.3, a=0.75, sig_c=0.15, sig_u=0.25, phi=0.5,
                          seed_share=0.6, k=2, spike_sigma=1.0, g_sigma=0.4),
  'S2_imp_noisy':    dict(pay='imp', s_val=1.2, s_imp=1.5, a=0.6, sig_c=0.25, sig_u=0.45, phi=0.7,
                          seed_share=0.75, k=2, spike_sigma=1.5, g_sigma=0.6),
  'S3_click_cpc1':   dict(pay='click', cpc=1.0, s_cpc=1.0, sig_c=0.15, sig_u=0.25, phi=0.5,
                          seed_share=0.6, k=2, spike_sigma=1.0, g_sigma=0.4),
  'S4_click_cpc2.5': dict(pay='click', cpc=2.5, s_cpc=1.0, sig_c=0.15, sig_u=0.25, phi=0.5,
                          seed_share=0.6, k=2, spike_sigma=1.0, g_sigma=0.4),
  'S5_imp_frontloaded_news': dict(pay='imp', s_val=1.0, s_imp=1.3, a=0.75, sig_c=0.15, sig_u=0.25, phi=0.5,
                          seed_share=0.8, mode='front', spike_sigma=1.0, g_sigma=0.4),
}
THETAS = [2.0, 3.5, 5.0, 7.0, 9.0, 12.0]

def run_oc(R=2000, B=2000, seed=20261210, traffics=(5000, 10000, 30000), out='oc_results.json'):
    rng = np.random.default_rng(seed)
    res = {}
    for name, sc in SCEN.items():
        trs = traffics if sc.get('mode', 'weekly') == 'weekly' else (10000,)
        for tot in trs:
            bs = calibrate(sc, tot)
            for th in THETAS:
                t0 = time.time()
                pv, E = simulate(rng, R, sc, tot, th, bs)
                spec, J, Nreq, lohi = rule_spec(pv, E, B, rng)
                one60 = rule_onesided35(pv, E, 60); one90 = rule_onesided35(pv, E, 90)
                bay, bday = rule_bayes(pv, E)
                key = f'{name}|PV60={tot}|theta={th}'
                res[key] = dict(
                    spec_P=float((spec == 'P').mean()), spec_F=float((spec == 'F').mean()), spec_I=float((spec == 'I').mean()),
                    spec_judged_at60=float((J == 60).mean()), spec_median_J=float(np.median(J)),
                    spec_median_Nreq=float(np.median(Nreq[np.isfinite(Nreq)])) if np.isfinite(Nreq).any() else None,
                    spec_notjudged=float(np.isnan(lohi[:, 0]).mean()),
                    spec_median_width=float(np.nanmedian(lohi[:, 1] - lohi[:, 0])) if (~np.isnan(lohi[:, 0])).any() else None,
                    one35_P60=float((one60 == 'P').mean()), one35_P90=float((one90 == 'P').mean()),
                    bayes_P=float((bay == 'P').mean()), bayes_F=float((bay == 'F').mean()),
                    bayes_stop60=float((bday == 60).mean()), bayes_median_day=float(np.median(bday)),
                    median_PV90=float(np.median(pv.sum(1))), median_PV60=float(np.median(pv[:, :60].sum(1))),
                    secs=round(time.time() - t0, 1))
                print(key, json.dumps(res[key]), flush=True)
    with open(out, 'w') as f:
        json.dump(dict(seed=seed, R=R, B=B, results=res, scen=SCEN), f, indent=1)
    return res

if __name__ == '__main__':
    mode = sys.argv[1] if len(sys.argv) > 1 else 'oc'
    if mode == 'oc':
        run_oc()
