//! How sure is the finish? A Monte Carlo simulation over the real scheduler: every run draws
//! a duration for each unfinished task from its three-point estimate (or the project's
//! default range), schedules the whole plan again and notes when it ends and what it costs.
//!
//! Each draw depends only on the seed, the run and the task's id, so the same seed always
//! gives the same answer and changing one task doesn't reshuffle the luck of the others.

use crate::calendar::*;
use crate::model::*;
use crate::schedule::*;
use crate::server::{js, load, num, reply, Ctx, Req, Resp};
use std::collections::HashMap;

pub const PERCENTILES: [usize; 10] = [10, 20, 30, 40, 50, 60, 70, 80, 90, 95];
/// Task-visits one request may cost; big plans get fewer runs (the answer says how many).
const MAX_VISITS: usize = 30_000_000;

#[derive(Clone, Copy, Debug)]
pub struct Opts {
    pub runs: usize,
    pub seed: u64,
    /// Instead of the project's own `risk` line.
    pub range: Option<(u32, u32)>,
    pub correlation: Option<u32>,
    /// A day to give the odds for.
    pub by: Option<i64>,
}

impl Default for Opts {
    fn default() -> Self {
        Opts { runs: 2000, seed: 1, range: None, correlation: None, by: None }
    }
}

/// What to watch: a task whose duration is uncertain.
pub struct TaskRisk {
    pub i: usize,
    /// Share of the runs in which it was on the path that sets the finish.
    pub criticality: f64,
    /// Correlation between its duration and the finish, −1 to 1.
    pub sensitivity: f64,
    /// Criticality × how much its duration varies compared with the finish: the order to worry in.
    pub impact: f64,
    /// Mean duration in minutes.
    pub mean: f64,
}

/// A milestone or a task with a deadline.
pub struct MarkRisk {
    pub i: usize,
    /// Its finish in every run, sorted.
    pub ends: Vec<i64>,
    /// Odds of meeting the deadline, if it has one.
    pub met: Option<f64>,
}

pub struct Risk {
    pub runs: usize,
    pub range: Option<(u32, u32)>,
    pub correlation: u32,
    /// Tasks with an estimate of their own, and tasks using the default range.
    pub estimated: usize,
    pub defaulted: usize,
    /// The plan as it stands.
    pub plan: Schedule,
    /// Every run's finish and cost, sorted.
    pub ends: Vec<i64>,
    pub costs: Vec<f64>,
    pub tasks: Vec<TaskRisk>,
    pub marks: Vec<MarkRisk>,
}

/// The value that `pc` percent of the runs don't exceed.
pub fn percentile<T: Copy>(sorted: &[T], pc: usize) -> T {
    sorted[(sorted.len() * pc).div_ceil(100).clamp(1, sorted.len()) - 1]
}

/// Share of the runs at or before `x`.
fn odds(sorted: &[i64], x: i64) -> f64 {
    sorted.partition_point(|&e| e <= x) as f64 / sorted.len() as f64
}

const STEPS: usize = 512;

/// The PERT-beta distribution between 0 and 1 with its peak at `mode`, as a table from
/// probability to value.
fn beta(mode: f64) -> Vec<f64> {
    let (a, b) = (4.0 * mode, 4.0 - 4.0 * mode);
    let mut sum = vec![0.0; STEPS + 1];
    for k in 0..STEPS {
        let x = (k as f64 + 0.5) / STEPS as f64;
        sum[k + 1] = sum[k] + x.powf(a) * (1.0 - x).powf(b);
    }
    let all = sum[STEPS];
    let mut k = 0;
    (0..=STEPS)
        .map(|q| {
            let want = all * q as f64 / STEPS as f64;
            while k < STEPS - 1 && sum[k + 1] < want {
                k += 1;
            }
            let w = sum[k + 1] - sum[k];
            ((k as f64 + if w > 0.0 { (want - sum[k]) / w } else { 0.0 }) / STEPS as f64).clamp(0.0, 1.0)
        })
        .collect()
}

/// A number in (0, 1).
fn uniform(a: u64, b: u64) -> f64 {
    ((mix(a, b) >> 11) as f64 + 0.5) / (1u64 << 53) as f64
}

/// A standard normal number (Box–Muller).
fn normal(a: u64, b: u64) -> f64 {
    let (u, v) = (uniform(a, b), uniform(a ^ 0x5bd1_e995, b));
    (-2.0 * u.ln()).sqrt() * (2.0 * std::f64::consts::PI * v).cos()
}

/// The share of a normal distribution below `z` (Abramowitz & Stegun 7.1.26).
fn below(z: f64) -> f64 {
    let x = z.abs() / std::f64::consts::SQRT_2;
    let t = 1.0 / (1.0 + 0.327_591_1 * x);
    let tail = t * (0.254_829_592 + t * (-0.284_496_736 + t * (1.421_413_741 + t * (-1.453_152_027 + t * 1.061_405_429)))) * (-x * x).exp();
    if z < 0.0 { tail / 2.0 } else { 1.0 - tail / 2.0 }
}

/// One uncertain task.
struct Draw {
    i: usize,
    lo: f64,
    span: f64,
    table: usize,
    /// Share still to do.
    left: f64,
    /// Cost per minute of duration.
    rate: f64,
    crit: usize,
    x: f64,
    xx: f64,
    xy: f64,
}

pub fn simulate(p: &Project, o: &Opts) -> Result<Risk, String> {
    let mut pr = Prep::new(p)?;
    let plan = schedule_prep(&pr);
    let n = p.tasks.len();
    let range = o.range.or(p.risk.range);
    let correlation = o.correlation.unwrap_or(p.risk.correlation).min(100);
    let runs = o.runs.clamp(1, 100_000).min((MAX_VISITS / n.max(1)).max(100));
    let mut tables: Vec<Vec<f64>> = vec![];
    let mut known: HashMap<i64, usize> = HashMap::new();
    let mut draws: Vec<Draw> = vec![];
    let (mut estimated, mut defaulted) = (0, 0);
    for (i, t) in p.tasks.iter().enumerate() {
        let sc = &plan.tasks[i];
        if sc.summary || sc.inactive || sc.done {
            continue;
        }
        let eff = pr.eff[i] as f64;
        let (lo, mode, hi) = match (t.est, range) {
            (Some([a, m, b]), _) => (a as f64, m as f64, b as f64),
            (None, Some((a, b))) if eff > 0.0 => (eff * a as f64 / 100.0, eff, eff * b as f64 / 100.0),
            _ => continue,
        };
        if t.est.is_some() {
            estimated += 1;
        } else {
            defaulted += 1;
        }
        let span = hi - lo;
        let key = if span > 0.0 { ((mode - lo) / span * 1000.0).round() as i64 } else { 500 };
        let table = *known.entry(key).or_insert_with(|| {
            tables.push(beta(key as f64 / 1000.0));
            tables.len() - 1
        });
        let rate = if eff > 0.0 { ((sc.cost - task_cost(p, t, 0).0) / eff).max(0.0) } else { 0.0 };
        draws.push(Draw { i, lo, span, table, left: 1.0 - t.pct as f64 / 100.0, rate, crit: 0, x: 0.0, xx: 0.0, xy: 0.0 });
    }
    let mut marks: Vec<MarkRisk> = (0..n)
        .filter(|&i| !plan.tasks[i].inactive && !plan.tasks[i].done && (p.tasks[i].deadline.is_some() || (!plan.tasks[i].summary && pr.eff[i] == 0 && p.tasks[i].est.is_none())))
        .map(|i| MarkRisk { i, ends: Vec::with_capacity(runs), met: None })
        .collect();
    let limited = p.tasks.iter().any(|t| t.deadline.is_some() || t.constraint.date().is_some());
    let planned = pr.eff.clone();
    let (mut ends, mut costs) = (Vec::with_capacity(runs), Vec::with_capacity(runs));
    let (mut y1, mut y2) = (0.0, 0.0);
    let rho = correlation as f64 / 100.0;
    let (own, shared) = ((1.0 - rho).sqrt(), rho.sqrt());
    let base = pr.cals.base.clone();
    let mut xs = vec![0.0; draws.len()];
    for run in 0..runs {
        let stream = mix(o.seed, run as u64);
        let common = if correlation > 0 { normal(stream, u64::MAX) } else { 0.0 };
        let mut cost = plan.cost;
        for (d, x) in draws.iter().zip(xs.iter_mut()) {
            let id = p.tasks[d.i].id as u64;
            let u = if correlation > 0 { below(shared * common + own * normal(stream, id)) } else { uniform(stream, id) };
            let at = u.clamp(0.0, 1.0) * STEPS as f64;
            let k = (at as usize).min(STEPS - 1);
            let tb = &tables[d.table];
            let len = d.lo + d.span * (tb[k] + (tb[k + 1] - tb[k]) * (at - k as f64));
            // Only what's left to do is uncertain.
            let eff = pr.part[d.i] + (len * d.left).round() as i64;
            pr.eff[d.i] = eff;
            cost += d.rate * (eff - planned[d.i]) as f64;
            *x = eff as f64;
        }
        pr.limits = true;
        let mut r = pr.passes();
        if limited {
            // Critical here means "sets the finish", not "is late for a deadline".
            pr.limits = false;
            pr.backward(&mut r);
        }
        let y = base.work_between(pr.t0, r.finish) as f64;
        y1 += y;
        y2 += y * y;
        for (d, &x) in draws.iter_mut().zip(&xs) {
            d.crit += r.s[d.i].crit as usize;
            d.x += x;
            d.xx += x * x;
            d.xy += x * y;
        }
        for m in &mut marks {
            m.ends.push(r.s[m.i].ef);
        }
        ends.push(r.finish);
        costs.push(cost);
    }
    let k = runs as f64;
    let sd = |sum: f64, sq: f64| (sq / k - (sum / k).powi(2)).max(0.0).sqrt();
    let sy = sd(y1, y2);
    let mut tasks: Vec<TaskRisk> = draws
        .iter()
        .map(|d| {
            let sx = sd(d.x, d.xx);
            let criticality = d.crit as f64 / k;
            let sensitivity = if sx > 1e-6 && sy > 1e-6 { ((d.xy / k - d.x / k * y1 / k) / (sx * sy)).clamp(-1.0, 1.0) } else { 0.0 };
            let len = if p.tasks[d.i].elapsed { sx * p.day_minutes as f64 / DAY as f64 } else { sx };
            TaskRisk { i: d.i, criticality, sensitivity, impact: if sy > 1e-6 { criticality * len / sy } else { 0.0 }, mean: d.x / k }
        })
        .collect();
    tasks.sort_by(|a, b| b.impact.total_cmp(&a.impact).then(b.criticality.total_cmp(&a.criticality)).then(a.i.cmp(&b.i)));
    ends.sort();
    costs.sort_by(f64::total_cmp);
    for m in &mut marks {
        m.ends.sort();
        m.met = p.tasks[m.i].deadline.map(|d| odds(&m.ends, (d + 1) * DAY));
    }
    Ok(Risk { runs, range, correlation, estimated, defaulted, plan, ends, costs, tasks, marks })
}

/// The day something that ends at `t` ends on.
pub fn end_day(t: i64) -> i64 {
    (t - 1).div_euclid(DAY)
}

fn share(x: f64) -> String {
    format!("{:.4}", x).trim_end_matches('0').trim_end_matches('.').to_string()
}

pub fn json(p: &Project, r: &Risk, o: &Opts) -> Result<String, String> {
    let t0 = p.start * DAY;
    let cal = p.calendar()?;
    let points = |v: &[i64]| -> String { PERCENTILES.iter().map(|&pc| (pc, percentile(v, pc))).map(|(pc, t)| format!(r#"{{"p":{pc},"t":{},"date":"{}"}}"#, t - t0, fmt_date(end_day(t).max(p.start)))).collect::<Vec<_>>().join(",") };
    // Bars of whole days, at most about 40.
    let (a, b) = (end_day(r.ends[0]), end_day(r.ends[r.ends.len() - 1]));
    let wide = (b - a + 1 + 39) / 40;
    let bars: Vec<String> = (0..=(b - a) / wide)
        .map(|k| (a + k * wide, a + (k + 1) * wide))
        .map(|(x, y)| (x, y, r.ends.partition_point(|&e| end_day(e) < y) - r.ends.partition_point(|&e| end_day(e) < x)))
        .map(|(x, y, n)| format!(r#"{{"from":"{}","to":"{}","n":{n}}}"#, fmt_date(x), fmt_date(y - 1)))
        .collect();
    let (c0, c1) = (r.costs[0], r.costs[r.costs.len() - 1]);
    let money: Vec<String> = if c1 - c0 < 0.01 {
        vec![format!(r#"{{"from":{},"to":{},"n":{}}}"#, num(c0), num(c1), r.runs)]
    } else {
        let w = (c1 - c0) / 20.0;
        let upto = |k: usize| if k == 20 { r.costs.len() } else { r.costs.partition_point(|&c| c < c0 + w * k as f64) };
        (0..20).map(|k| format!(r#"{{"from":{},"to":{},"n":{}}}"#, num(c0 + w * k as f64), num(c0 + w * (k + 1) as f64), upto(k + 1) - upto(k))).collect()
    };
    let marks: Vec<String> = r
        .marks
        .iter()
        .map(|m| {
            let t = &p.tasks[m.i];
            format!(
                r#"{{"id":{},"name":{},"plan":{},"deadline":{},"chance":{},"percentiles":[{}]}}"#,
                t.id,
                js(&t.name),
                r.plan.tasks[m.i].ef - t0,
                t.deadline.map_or("null".into(), |d| format!("\"{}\"", fmt_date(d))),
                m.met.map_or("null".into(), share),
                points(&m.ends)
            )
        })
        .collect();
    let tasks: Vec<String> = r
        .tasks
        .iter()
        .map(|x| {
            let t = &p.tasks[x.i];
            format!(r#"{{"id":{},"name":{},"criticality":{},"sensitivity":{},"impact":{},"mean":{},"estimated":{}}}"#, t.id, js(&t.name), share(x.criticality), share(x.sensitivity), share(x.impact), x.mean.round() as i64, t.est.is_some())
        })
        .collect();
    let mean = r.ends.iter().map(|&e| cal.work_between(r.plan.start, e)).sum::<i64>() / r.ends.len() as i64;
    let by = o.by.map_or("null".into(), |d| format!(r#"{{"date":"{}","chance":{}}}"#, fmt_date(d), share(odds(&r.ends, (d + 1) * DAY))));
    Ok(format!(
        r#"{{"ok":true,"runs":{},"asked":{},"seed":{},"range":{},"correlation":{},"estimated":{},"defaulted":{},"finish":{{"plan":{},"planDate":"{}","chance":{},"mean":{},"percentiles":[{}],"histogram":[{}]}},"by":{by},"cost":{{"plan":{},"chance":{},"mean":{},"percentiles":[{}],"histogram":[{}]}},"marks":[{}],"tasks":[{}]}}"#,
        r.runs,
        o.runs,
        o.seed,
        r.range.map_or("null".into(), |(a, b)| format!("[{a},{b}]")),
        r.correlation,
        r.estimated,
        r.defaulted,
        r.plan.finish - t0,
        fmt_date(end_day(r.plan.finish).max(p.start)),
        share(odds(&r.ends, r.plan.finish)),
        cal.add(r.plan.start, mean) - t0,
        points(&r.ends),
        bars.join(","),
        num(r.plan.cost),
        share(r.costs.partition_point(|&c| c <= r.plan.cost + 0.005) as f64 / r.runs as f64),
        num(r.costs.iter().sum::<f64>() / r.runs as f64),
        PERCENTILES.iter().map(|&pc| format!(r#"{{"p":{pc},"cost":{}}}"#, num(percentile(&r.costs, pc)))).collect::<Vec<_>>().join(","),
        money.join(","),
        marks.join(","),
        tasks.join(",")
    ))
}

/// `runs`, `seed`, `range=90-130`, `correlation=30`, `by=2027-01-15`.
fn opts(req: &Req) -> Result<Opts, String> {
    let mut o = Opts::default();
    let n = |k: &str| req.param(k).map(|v| v.trim_end_matches('%').parse::<u64>().map_err(|_| format!("bad {k} '{v}'"))).transpose();
    if let Some(r) = n("runs")? {
        o.runs = r.clamp(1, 100_000) as usize;
    }
    o.seed = n("seed")?.unwrap_or(o.seed);
    o.correlation = n("correlation")?.map(|c| c.min(100) as u32);
    o.range = req.param("range").map(|v| RiskOpts::parse_range(&v)).transpose()?;
    o.by = req.param("by").map(|v| parse_date(&v)).transpose()?;
    Ok(o)
}

pub fn route(req: &Req, ctx: &Ctx) -> Option<Resp> {
    match (req.method.as_str(), req.path.as_str()) {
        ("GET", "/api/risk") => Some(reply(opts(req).and_then(|o| {
            let p = load(&ctx.path())?;
            json(&p, &simulate(&p, &o)?, &o)
        }))),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(text: &str, o: Opts) -> (Project, Risk) {
        let p = Project::parse(&format!("start 2026-11-09\n{text}")).unwrap();
        let r = simulate(&p, &o).unwrap();
        (p, r)
    }

    #[test]
    fn the_beta_table_matches_the_pert_mean() {
        for mode in [0.0, 0.1, 0.5, 0.8, 1.0] {
            let t = beta(mode);
            assert_eq!((t[0] * 100.0).round(), 0.0);
            assert!(t.windows(2).all(|w| w[0] <= w[1]) && t[STEPS] > 0.99);
            let mean = t.iter().sum::<f64>() / t.len() as f64;
            assert!((mean - (1.0 + 4.0 * mode) / 6.0).abs() < 0.004, "mode {mode}: {mean}");
        }
        assert!((below(0.0) - 0.5).abs() < 1e-6 && (below(1.6449) - 0.95).abs() < 1e-4 && (below(-1.6449) - 0.05).abs() < 1e-4);
    }

    #[test]
    fn one_task_follows_its_estimate() {
        let (p, r) = run("task 1 | A | 10d | | | | est=5d/10d/25d; deadline=2026-11-20", Opts { runs: 5000, ..Default::default() });
        let mean = r.tasks[0].mean / 480.0;
        assert!((mean - 70.0 / 6.0).abs() < 0.15, "PERT mean is 11.67 days, not {mean}");
        assert_eq!(r.tasks[0].criticality, 1.0);
        assert!(r.tasks[0].sensitivity > 0.99);
        // The odds of the deadline and of the planned finish are the same: it's the same day.
        let met = r.marks[0].met.unwrap();
        assert!((met - odds(&r.ends, r.plan.finish)).abs() < 1e-9 && met > 0.25 && met < 0.45, "{met}");
        assert!(r.ends[0] >= r.plan.start && percentile(&r.ends, 10) < percentile(&r.ends, 90));
        let j = json(&p, &r, &Opts::default()).unwrap();
        crate::insight::tests::check_json(&j);
    }

    #[test]
    fn the_same_seed_gives_the_same_answer() {
        let p = crate::schedule::plan(80, 6, 4, |_| "deadline=2027-03-01".into());
        let j = |seed, corr| {
            let o = Opts { runs: 300, seed, range: Some((80, 150)), correlation: corr, by: Some(p.start + 60) };
            json(&p, &simulate(&p, &o).unwrap(), &o).unwrap()
        };
        assert_eq!(j(1, None), j(1, None));
        assert_eq!(j(7, Some(40)), j(7, Some(40)));
        assert_ne!(j(1, None), j(2, None));
        crate::insight::tests::check_json(&j(1, None));
    }

    #[test]
    fn a_change_to_one_task_does_not_reshuffle_the_others() {
        let text = "task 1 | A | 10d | | | | est=5d/10d/20d\n";
        let (_, a) = run(text, Opts::default());
        let (_, b) = run(&format!("{text}task 2 | B | 1d | | | | est=1d/1d/2d"), Opts::default());
        assert_eq!(a.ends, b.ends);
    }

    #[test]
    fn parallel_paths_share_the_criticality() {
        let (p, r) = run("risk default 50%-200%\ntask 1 | A | 10d\ntask 2 | B | 10d\ntask 3 | Short | 1d\ntask 4 | End | 0 | 1,2,3", Opts::default());
        let c = |id: u32| r.tasks.iter().find(|t| p.tasks[t.i].id == id).unwrap().criticality;
        assert!((c(1) + c(2) - 1.0).abs() < 0.05 && c(1) > 0.4 && c(2) > 0.4 && c(3) == 0.0, "{} {} {}", c(1), c(2), c(3));
        assert!(odds(&r.ends, r.plan.finish) < 0.35, "two paths make the planned date less likely than one");
        assert_eq!(p.tasks[r.tasks[2].i].id, 3, "what matters least comes last");
    }

    #[test]
    fn correlation_widens_the_result() {
        let chain: String = (1..=20).map(|i| format!("task {i} | T | 5d | {}\n", if i > 1 { (i - 1).to_string() } else { String::new() })).collect();
        let width = |c| {
            let (_, r) = run(&chain, Opts { range: Some((70, 160)), correlation: Some(c), ..Default::default() });
            percentile(&r.ends, 90) - percentile(&r.ends, 10)
        };
        assert!(width(60) > width(0) * 2);
    }

    #[test]
    fn finished_work_and_the_part_done_are_certain() {
        let (_, r) = run("risk default 50%-200%\nresource Ana | rate 100\ntask 1 | A | 4d | | Ana | 100\ntask 2 | B | 10d | 1 | Ana | 90 | as=2026-11-13T08:00", Opts::default());
        assert_eq!((r.tasks.len(), r.defaulted), (1, 1));
        assert!(percentile(&r.ends, 95) - r.ends[0] <= 3 * DAY, "only one day is left");
        // The cost moves with the work that's left.
        assert!(r.costs[0] >= 13_000.0 * 0.8 && r.costs[r.costs.len() - 1] <= 8.0 * 100.0 * 15.0 && r.costs[0] < r.costs[r.costs.len() - 1]);
    }

    #[test]
    fn nothing_uncertain_and_nothing_at_all() {
        for text in ["", "task 1 | A | 3d", "task 1 | A | 3d | | | | inactive; est=1d/2d/3d", "task 1 | A | 3d | | | 100 | est=1d/2d/3d"] {
            let (p, r) = run(text, Opts { runs: 50, ..Default::default() });
            assert!(r.tasks.is_empty() && r.ends.iter().all(|&e| e == r.plan.finish), "{text}");
            crate::insight::tests::check_json(&json(&p, &r, &Opts::default()).unwrap());
        }
    }

    #[test]
    fn late_as_possible_with_a_deadline_keeps_its_place() {
        let (_, r) = run("risk default 90%-110%\ntask 1 | Long | 20d\ntask 2 | A | 2d | | | | alap; deadline=2026-11-13", Opts { runs: 100, ..Default::default() });
        assert_eq!(r.marks[0].met, Some(1.0));
    }

    #[test]
    fn is_fast() {
        let p = crate::schedule::plan(500, 20, 9, |i| if i % 10 == 0 { "deadline=2027-06-01".into() } else { String::new() });
        let _turn = crate::clock::one_at_a_time();
        let t = crate::clock::now_us();
        let r = simulate(&p, &Opts { range: Some((80, 150)), ..Default::default() }).unwrap();
        let secs = (crate::clock::now_us() - t) as f64 / 1e6;
        println!("2,000 runs of 500 tasks in {secs:.2} s");
        assert_eq!(r.runs, 2000);
        assert!(secs < 8.0, "{secs} s");
        let p = crate::schedule::plan(10_000, 100, 9, |_| String::new());
        let r = simulate(&p, &Opts { range: Some((80, 150)), runs: 100, ..Default::default() }).unwrap();
        assert_eq!((r.runs, r.tasks.len()), (100, 10_000));
    }
}
