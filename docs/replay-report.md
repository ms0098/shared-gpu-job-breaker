# Trace replay report

## Data cleaning

- valid rows replayed: **478**
- exact duplicates skipped: **14**
  - line 42 duplicates line 41: `2025-03-03T13:34:00Z,nlp,2,15,18,high,succeeded`
  - line 117 duplicates line 115: `2025-03-04T17:29:00Z,nlp,2,45,3,low,failed`
  - line 147 duplicates line 146: `2025-03-05T06:10:08Z,vision,1,30,24,normal,succeeded`
  - line 160 duplicates line 159: `2025-03-05T06:10:29Z,vision,1,30,38,normal,succeeded`
  - line 189 duplicates line 188: `2025-03-05T06:11:06Z,vision,1,30,37,normal,succeeded`
  - line 194 duplicates line 193: `2025-03-05T06:11:12Z,vision,1,30,28,normal,succeeded`
  - line 226 duplicates line 225: `2025-03-05T06:12:04Z,vision,1,30,33,normal,succeeded`
  - line 228 duplicates line 227: `2025-03-05T06:12:07Z,vision,1,30,30,normal,succeeded`
  - line 286 duplicates line 284: `2025-03-05T06:14:18Z,vision,1,30,25,normal,succeeded`
  - line 290 duplicates line 289: `2025-03-05T06:14:22Z,vision,1,30,32,normal,succeeded`
  - line 352 duplicates line 351: `2025-03-05T19:01:00+01:00,forecast,2,60,22,normal,cancelled`
  - line 360 duplicates line 359: `2025-03-06T02:42:00Z,vision,4,30,2,normal,cancelled`
  - line 453 duplicates line 452: `2025-03-07T09:21:00Z,platform,2,45,48,low,succeeded`
  - line 464 duplicates line 463: `2025-03-07T14:09:00Z,nlp,1,240,243,high,succeeded`
- invalid rows rejected: **2**
  - line 88: gpus=3 is not one of 1, 2, 4, 8 — `2025-03-04T10:00:00Z,nlp,3,60,55,normal,succeeded`
  - line 393: gpus=16 is not one of 1, 2, 4, 8 — `2025-03-06T11:00:00Z,nlp,16,120,100,normal,succeeded`
- timestamps with a non-UTC offset normalised to UTC: **15**
- rows out of chronological order in the file (sorted before replay): **22**

## Policy comparison

| policy | total cost | idle cost | idle % | p50 / p90 / p99 wait (min) | started ≤10 min | nodes | failed boots | capacity errors | requeued | drift |
|---|---|---|---|---|---|---|---|---|---|---|
| shared | $3199.14 | $962.27 | 30.08% | 4.2 / 73.8 / 94.3 | 69.5% | 106 | 5 | 12 | 0 | 0 |
| isolated | $3423.36 | $1170.40 | 34.19% | 5.7 / 121.7 / 153.1 | 63.4% | 160 | 7 | 19 | 0 | 0 |
| isolated+interruptible | $2918.08 | $858.49 | 29.42% | 6.7 / 113.6 / 146.2 | 60% | 209 | 11 | 26 | 10 | 0 |

### shared: wait time and cost per team (minutes)

| team | jobs | p50 | p90 | p99 | max | started ≤10 min | gpu-hours | idle cost attributed | total cost |
|---|---|---|---|---|---|---|---|---|---|
| forecast | 63 | 0 | 4 | 7.3 | 7.3 | 100% | 166.85 | $149.75 | $329.26 |
| nlp | 80 | 0 | 7.2 | 19.5 | 19.5 | 96.3% | 365.65 | $201.08 | $596.04 |
| platform | 24 | 0 | 1 | 4.7 | 4.7 | 100% | 192.85 | $160.83 | $365.65 |
| speech | 56 | 4.7 | 7.6 | 22.7 | 22.7 | 92.9% | 985.6 | $163.18 | $1211.03 |
| vision | 255 | 24.6 | 85.2 | 97.1 | 97.5 | 45.5% | 381.4167 | $287.44 | $697.16 |

### isolated: wait time and cost per team (minutes)

| team | jobs | p50 | p90 | p99 | max | started ≤10 min | gpu-hours | idle cost attributed | total cost |
|---|---|---|---|---|---|---|---|---|---|
| forecast | 63 | 0 | 9.1 | 22.1 | 22.1 | 90.5% | 166.85 | $121.15 | $303.63 |
| nlp | 80 | 4.3 | 7.7 | 23 | 23 | 95% | 365.65 | $176.65 | $575.24 |
| platform | 24 | 0 | 6.3 | 7.7 | 7.7 | 100% | 192.85 | $308.63 | $513.99 |
| speech | 56 | 5.7 | 14.4 | 31.4 | 31.4 | 85.7% | 985.6 | $251.63 | $1301.62 |
| vision | 255 | 38.8 | 142 | 154.4 | 160.4 | 38.4% | 381.4167 | $312.34 | $728.88 |

### isolated+interruptible: wait time and cost per team (minutes)

| team | jobs | p50 | p90 | p99 | max | started ≤10 min | gpu-hours | idle cost attributed | total cost |
|---|---|---|---|---|---|---|---|---|---|
| forecast | 63 | 4.5 | 11.7 | 79.2 | 79.2 | 85.7% | 182.8594 | $167.16 | $320.34 |
| nlp | 80 | 4.1 | 8 | 37.2 | 37.2 | 90% | 365.65 | $173.26 | $548.02 |
| platform | 24 | 4.1 | 26.1 | 67.6 | 67.6 | 87.5% | 232.7383 | $234.20 | $449.96 |
| speech | 56 | 5.9 | 20.5 | 57.7 | 57.7 | 83.9% | 985.6 | $139.95 | $1091.63 |
| vision | 255 | 51.9 | 132 | 147 | 148.2 | 36.5% | 391.2806 | $143.92 | $508.13 |

