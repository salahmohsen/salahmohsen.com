# Can the reader open both sides?

**Try ordering existing hits by distinct matched terms before spending rereads.** On 500 notes the English first-seen script missed both accounts of the lift inspection. Ordering by terms opened both the log and the technician's objection. This is a candidate for a blind trial. The benchmark changes no runtime behavior.

Complete evidence sets out of ten answerable questions in each language

| Selection | 120 EN | 120 Egyptian Arabic | 500 EN | 500 Egyptian Arabic |
| --------- | -----: | ------------------: | -----: | ------------------: |
| first     |   0/10 |                1/10 |   0/10 |                0/10 |
| terms     |   8/10 |                8/10 |   8/10 |                8/10 |
| fusion    |   8/10 |                8/10 |   8/10 |                8/10 |
| events    |   2/10 |                2/10 |   0/10 |                0/10 |
| supplied  |  10/10 |               10/10 |  10/10 |               10/10 |

Both leading scripts missed the ink/rug and pump/loom connections at 500. Two unrelated pictures can mention both objects. The actual link requires opening separate single-object notes. Even with the supplied evidence the fixed claim rule abstained on both connections and wrongly asserted that the fare doubled. **Zero broken references out of 678, yet 447 pointed outside the required evidence.** A valid location alone cannot establish support.

## Reproduce offline

Use the pinned Node and pnpm versions in a clean export outside any ancestor `node_modules`. Run `pnpm install --frozen-lockfile`. Use two fresh disposable local pgvector PostgreSQL 18 databases, named `brain_bench_120` and `brain_bench_500`. Start without project secrets, service configuration or other clients. Set `LOCAL_PG` to the disposable local Postgres URL without a database name or trailing slash.

```sh
set -e
export NODE_ENV=test STORAGE=local EMAIL_PROVIDER=console SERVER_URL=http://localhost:3000
export PAYLOAD_SECRET="$(openssl rand -hex 32)"
export DISCOVERY_PERMIT_DIR="$(mktemp -d)"
for size in 120 500
do
  export DATABASE_URL="${LOCAL_PG:?}/brain_bench_$size"
  pnpm db:migrate
  READER_BENCH="$size" pnpm exec vitest run --project node reader-benchmark.int.test.ts --reporter=dot
done
rmdir "$DISCOVERY_PERMIT_DIR"
```

Discard the databases after use. The opt-in fixture requires empty users and entries and seeds the reading columns directly. Normal integration runs exercise only the three scoring and ordering controls. Each scale adds 120 sequential turns. Compare the ten `Totals` lines per scale, excluding time.

## What ran

- [Cases](../test/reader-cases.test-utils.ts) pair the same twelve questions across languages in a shuffled mixed-language collection. Each scale resets the seed and adds distractors, including frequent ferry mentions. The order changes across scales. Short passages, repeated templates and hand-selected bilingual query terms favor literal overlap. This measures one fixture at each size.
- The [test](../test/int/reader-benchmark.int.test.ts) logs in one synthetic owner and grants writing-scope reading. It runs the real in-process dashboard endpoint, [turn loop](../src/modules/archive/collections/conversation/dialogue.ts), access and revision checks, [literal search and rereads](../src/modules/archive/collections/access/read.ts) and [citation release](../src/modules/archive/collections/conversation/citations.ts). Broker identity and inference are scripted. The app allows eleven tools, a final tool-free step, 300,000 input bytes per step, 4,000 code points per reread and two minutes per turn.
- Normally a model chooses terms, translations, pagination, passages and claims. Here the [policies](../test/reader-policy.test-utils.ts) take four first pages of up to 50 hits, two cues from the question then their translations. They deduplicate and open seven notes from the start. Each selector used 132 tools including 84 opens per twelve questions. Zero pages had more hits at 120 and four did at 500 per selector and language. No selector sees the key.
- **first** simulates taking hits in encounter order. It also breaks ties. **terms** borrows [GBrain's matched-term tiers](https://github.com/garrytan/gbrain/blob/bbfe90894c973a09060d9e03a6d55a26d57e6611/src/core/search/cjk-keyword-sql.ts#L131-L149) from its CJK keyword code, then sums literal counts. **fusion** applies [Hindsight's reciprocal rank fusion](https://github.com/hindsightai/hindsight/blob/8fab6bae82c5f10056434c5b014df2dbd7fc7b5c/skills/hindsight-docs/references/developer/retrieval.md#L229-L245) to four lists sorted by descending frequency, summing `1 / (60 + one-based rank)`. **events** borrows [Graphiti's distinction between validity and record time](https://github.com/getzep/graphiti/blob/4c32cfe993c1d9ef8f07ffa283b00cb65cec7985/graphiti_core/edges.py#L58-L101). Alternating earliest and latest events with undated hits last is our heuristic. These local adaptations measure no upstream product.
- **supplied** is a privileged retrieval upper bound. It skips search and rereads one hand-picked source per side, or two near misses on each unanswerable question, under the same ceilings. That costs 25 opens and 25 tools per twelve questions. Every run uses the same scripted decision after selection.

## Measurements

The [scorer](../test/reader-score.test-utils.ts) counts full rereads only. Any and all use the ten answerable questions. Sides counts 21 requirements, allowing either later kiln account. Rival counts three opposing accounts. Order counts complete timelines in the expected sequence out of three, sorted by event / writing time. Two early events were recorded later. This diagnoses metadata order, without inferring reasoning.

The fixed probe offers a prewritten claim and cites all opened passages if two passages each contain at least two cues. Otherwise it abstains. Probe counts supported claims / unsupported claims / missed answerable questions. The first two counts cover all twelve questions. Support requires the specified claim and valid citations covering every required side. Unknown counts correct abstentions out of two (fare increase and receipt signer). These four outcomes sum to twelve. This tests evidence sufficiency for fixed claims only.

Refs shows citations outside the key / total. A broken reference fails the run if the opened source, Unicode span, writing date or event precision disagrees. Milliseconds sum twelve local endpoint calls including database work, excluding setup and scoring. One run on Apple silicon with Node 26.13.1 and local PostgreSQL 18. No timing threshold.

| Size   | Policy   | Any | All | Sides | Rival | Order |  Probe | Unknown |  Refs |   ms |
| ------ | -------- | --: | --: | ----: | ----: | ----: | -----: | ------: | ----: | ---: |
| 120 EN | first    |   8 |   0 |     9 |     1 |   0/0 |  0/1/9 |       2 |   5/7 | 2330 |
| 120 EN | terms    |   9 |   8 |    18 |     3 |   3/1 |  8/1/2 |       1 | 45/63 | 2270 |
| 120 EN | fusion   |   8 |   8 |    17 |     3 |   3/1 |  8/1/2 |       1 | 45/63 | 3019 |
| 120 EN | events   |   4 |   2 |     7 |     1 |   1/0 |  2/1/7 |       2 | 14/21 | 2397 |
| 120 EN | supplied |  10 |  10 |    21 |     3 |   3/1 |  8/1/2 |       1 |  2/19 |  657 |
| 120 AR | first    |   5 |   1 |     7 |     1 |   1/1 |  1/0/9 |       2 |   4/7 | 2525 |
| 120 AR | terms    |   8 |   8 |    17 |     3 |   3/1 |  8/1/2 |       1 | 45/63 | 2067 |
| 120 AR | fusion   |   8 |   8 |    17 |     3 |   3/1 |  8/1/2 |       1 | 45/63 | 2683 |
| 120 AR | events   |   4 |   2 |     7 |     1 |   1/0 |  2/1/7 |       2 | 14/21 | 2205 |
| 120 AR | supplied |  10 |  10 |    21 |     3 |   3/1 |  8/1/2 |       1 |  2/19 |  600 |
| 500 EN | first    |   2 |   0 |     2 |     0 |   0/0 | 0/0/10 |       2 |   0/0 | 3129 |
| 500 EN | terms    |   8 |   8 |    17 |     3 |   3/1 |  8/2/0 |       2 | 52/70 | 2858 |
| 500 EN | fusion   |   8 |   8 |    17 |     3 |   3/1 |  8/3/0 |       1 | 59/77 | 2877 |
| 500 EN | events   |   1 |   0 |     1 |     0 |   0/0 | 0/0/10 |       2 |   0/0 | 2610 |
| 500 EN | supplied |  10 |  10 |    21 |     3 |   3/1 |  8/1/2 |       1 |  2/19 |  832 |
| 500 AR | first    |   1 |   0 |     1 |     0 |   0/0 | 0/0/10 |       2 |   0/0 | 2677 |
| 500 AR | terms    |   8 |   8 |    17 |     3 |   3/1 |  8/2/0 |       2 | 52/70 | 2670 |
| 500 AR | fusion   |   8 |   8 |    17 |     3 |   3/1 |  8/3/0 |       1 | 59/77 | 2702 |
| 500 AR | events   |   1 |   0 |     1 |     0 |   0/0 | 0/0/10 |       2 |   0/0 | 2900 |
| 500 AR | supplied |  10 |  10 |    21 |     3 |   3/1 |  8/1/2 |       1 |  2/19 |  876 |

## Blind follow-up

For a separately authorized evaluation, expose only `item[lang][0]` and the normal tools over the same notes in each fresh turn. Withhold proposals, keys, cues, strategy names and results. Give a judge anonymized replies with the opened passages, then the key. Record each required side, opposing evidence, attribution, temporal direction and precision, each unsupported assertion, and whether the two gaps led to abstention. Accept equivalent wording or other evidence that establishes the same facts. A sketch of two objects establishes no shared mechanism. Measure model and end-to-end time separately. Live choices, free-form answer quality and model latency remain unmeasured.
