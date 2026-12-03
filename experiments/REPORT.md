# Does a graph model seat people better? Planner comparison

**Short answer:** the current planner already models attendees as a graph (requests are links, groups are connected components). Smarter ways of *cutting* that graph (community detection, balanced partitioning) don't beat it. What helps is a **stronger search after packing**: adding a simulated-annealing step raises the share of people seated with someone they asked for by about 3 points on average and up to 9 points on hard datasets, with zero avoid conflicts and the same plan every run. On the seed data, the current planner already reaches the ceiling, so nothing can do better there.

Full numbers: [results.md](results.md) (5 seeds per dataset, 200 and 400 people). Rerun with `node experiments/compare-planners.ts` (about 12 minutes), or add `--quick` for one seed.

## What was compared

All candidates keep the seating rule (tables of exactly 10, plus one remainder table) and use the brief's priorities: no avoid conflicts, then the most people satisfied, then the most requests met. The harness checks that its copy of the current planner gives exactly `makePlan`'s plan on every dataset.

| | Cut people into pieces | Then search |
|---|---|---|
| **A. current** | whole groups (components); a group too big for any gap is cut as a breadth-first prefix | pairwise swaps |
| **B** | as A | pairwise swaps, then simulated annealing (single and linked-pair swaps), then pairwise swaps again |
| **C** | groups bigger than a table split by weighted label propagation (community detection; mutual = 2, one-way = 1, avoid = −5) | pairwise swaps |
| **C+** | as C | as B |
| **D** | size-capped agglomeration (the coarsening step of a multilevel partitioner): merge the most-linked clusters while they fit a table and nobody avoids anybody | Kernighan–Lin swaps maximising weighted links kept (mutual 2, one-way 1, avoid −1000) |
| **D2** | as D | pairwise swaps |
| **E** | as D | as B |

Annealing uses a fixed seed and a fixed number of steps (2,000 per person), not a time limit, so it is deterministic. Its score is the brief's priority order as one number: an avoid conflict costs 10⁷, a satisfied person is worth 10⁴, a request met is worth 1.

Datasets (generated with a seeded random generator, sign-up order shuffled):
- the 187 sign-ups `npm run seed` makes
- larger groups (8–25)
- many mutual pairs
- long chains (15–40)
- dense cliques (6–14, everyone asks for up to 9 others)
- heavy avoids (15% of people avoid 1–3 others, half in their own group)
- a random mix shaped like the seed data, with some unmatched names and 5% avoids

The generated datasets were each run at 200 and 400 people, 5 seeds each.

## Results: % of people who asked for someone and are seated with at least one of them

Averages over 5 seeds. The ceiling is everyone whose request points to someone who signed up; it is 100% on all generated datasets. In the timing row, "200 / 400" means median runtime at 200 people and at 400 people.

| Dataset | A. current | B. + annealing | C. communities | D. clusters + KL | D2. clusters + swap | E. clusters + annealing |
|---|---:|---:|---:|---:|---:|---:|
| Seed data (187; ceiling 83.7%) | **83.7** | **83.7** | **83.7** | **83.7** | **83.7** | **83.7** |
| Larger groups, 200 | 90.8 | 98.4 | 90.7 | 90.8 | 92.4 | **98.6** |
| Larger groups, 400 | 89.2 | **98.1** | 88.9 | 90.9 | 92.7 | 97.9 |
| Mutual pairs, 200 | 99.8 | **100** | 99.9 | 99.9 | 99.9 | **100** |
| Mutual pairs, 400 | 99.8 | **100** | **100** | **100** | **100** | **100** |
| Long chains, 200 | 93.6 | **98.7** | 86.0 | 90.7 | 91.6 | 98.5 |
| Long chains, 400 | 93.4 | **97.7** | 83.6 | 90.0 | 91.1 | 97.5 |
| Dense cliques, 200 | 98.1 | **100** | 98.1 | 97.4 | 98.3 | **100** |
| Dense cliques, 400 | 98.5 | **100** | 98.5 | 97.5 | 98.5 | **100** |
| Heavy avoids, 200 | 90.6 | **93.9** | 89.5 | 91.5 | 91.9 | 93.8 |
| Heavy avoids, 400 | 90.6 | **94.9** | 90.8 | 93.1 | 93.3 | **94.9** |
| Random mix, 200 | 93.6 | **95.9** | 93.7 | 94.6 | 94.6 | 95.7 |
| Random mix, 400 | 94.9 | **97.8** | 94.8 | 96.7 | 96.8 | 97.7 |
| **Average** | 93.6 | **96.9** | 92.2 | 93.6 | 94.2 | 96.8 |
| Avoid conflicts (all runs) | 0 | 0 | 0 | 0 | 0 | 0 |
| Same plan every run | yes | yes | yes | yes | yes | yes |
| Median ms, 200 / 400 (worst dataset) | 194 / 899 | 1,295 / 3,479 | 173 / 945 | 28 / 114 | 181 / 722 | 1,252 / 3,276 |
| Median ms, 200 / 400 (typical) | 10–30 / 40–100 | 130–250 / 300–580 | similar to A | 3–7 / 10–33 | 5–23 / 22–93 | 130–250 / 300–500 |

The worst case for runtime is dense cliques, where everyone has 9 requests. A realistic 200-person event takes about 0.15–0.25 s with annealing.

### What annealing costs

Annealing optimises the brief's order strictly, so it gives up requests met when that seats one more person with somebody:

| Dataset | Requests met, A → B | Groups split, A → B (of those, groups of 10 or fewer) |
|---|---|---|
| Larger groups, 400 | 463 → 452 (−2%) | 20.4 → 22.6 (0.4 → 2.6) |
| Long chains, 400 | 445 → 417 (−6%) | 14.8 → 15.0 |
| Heavy avoids, 400 | 422 → 422 | 31.4 → 33.0 |
| Random mix, 400 | 377 → 376 | 13.2 → 16.6 (7.6 → 11) |
| Dense cliques, 400 | 2,695 → 2,217 (−18%) | 17 → 25 (1.2 → 9.2) |

Dense cliques are where the trade is sharpest. Getting the last 6 people (1.5%) seated with someone breaks up cliques, which then each sit with fewer of their friends. Everyone still sits with at least one person they asked for, but there are more split flags for the organiser to read.

## Findings on each idea

1. **Weighted graph (mutual ask = 2).** As the main objective (D), it keeps the most mutual pairs and requests met, but it seats fewer people with somebody. That gets the brief's order backwards. Its only useful role is as a tie-breaker after "satisfied", and A–E already prefer more requests met at that level.
2. **Community detection to split big groups (C).** This is no better than the breadth-first prefix, and clearly worse on long chains (−8 to −10 points). Label propagation cuts a chain into many small pieces, which are then packed far apart. The breadth-first prefix fills one table at a time from a connected stretch, which suits a chain well.
3. **Balanced partitioning (D, D2: size-capped agglomeration + Kernighan–Lin).** These are slightly better than A on larger groups, avoids and mixed data (+1 to +3 points). They are worse on chains and fastest overall. Once annealing runs afterwards (E vs B), the starting point no longer matters.
4. **Avoids as negative edges.** Every candidate kept zero avoid conflicts, including those that treat avoids as heavy negative weights (D) or as the top priority (A, B). The current hard-priority treatment is enough.
5. **Stronger local search (B: annealing with single and linked-pair swaps).** This is the only change that consistently helps. It closes about two thirds of the gap to the ceiling (14.5 → 5.1 people on average) and is deterministic.
6. **Split flags based on communities (F).** Not worth it. The brief defines a group as everyone linked by a request in either direction, so the flags already match what the organiser expects. Communities also shift whenever a few sign-ups change, which makes flags harder to explain, and the split counts barely differ between C and A.

### Also found
- **No planner gives the same tables when sign-ups arrive in a different order.** This includes the current one. The brief only needs the same sign-ups to give the same plan, and the store returns them in a fixed order, so it holds today. If you want a plan that ignores sign-up order, sort people by email at the start of `makePlan`. That's one line and doesn't change quality.
- **On the seed data, every candidate reaches the ceiling: 118 of 141.** The remaining 23 typed a first name only, kept a name that couldn't be matched, or picked someone who never signed up. No planner can seat them with someone, so the seed data's 83.7% is about matching names, not seating.

## Decision

Option 1 was chosen, and `makePlan` now runs candidate B. The harness checks that `makePlan` gives exactly candidate B's plan on every dataset. In [results.md](results.md), the row labelled "A. current" is the planner as it was before this change.

## Recommendation

**Option 1 (recommended): add the annealing step to `makePlan` (candidate B).** Keep today's group packing and swap search, then add annealing and a final swap pass. Expected:
- +3 points satisfied on average, up to +9 on events with big groups
- zero avoid conflicts
- deterministic
- about 0.2 s for 200 people

The cost is a few percent fewer requests met in some cases, and a couple more split flags. Tests would cover:
- the same input gives the same plan
- table sizes stay exact
- no avoid conflicts, even when that is hard to achieve
- a case the current swap search gets stuck on and annealing fixes

**Option 2: do nothing.** The current planner already reaches the ceiling on the seed data, and the brief's 90% aim is limited by name matching, not seating. Choose this if you want plans to stay exactly as they are and if real friend groups look like the seed data (small groups, short chains).

**Option 3: annealing that also counts split groups.** This is like option 1, but each split group costs points in the score. The penalty ranks below "satisfied" and above "requests met", so the search keeps groups whole where that costs nobody their only friend at the table. This would add a priority the brief doesn't state yet, so the brief would need updating. It also needs one more experiment to confirm it keeps most of the gain.

Any option can be paired with the one-line sort by email, if plans should not depend on sign-up order.
