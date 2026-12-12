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
| shared | $3200.35 | $962.09 | 30.06% | 5 / 96.7 / 125 | 65.5% | 120 | 5 | 14 | 0 | 0 |
| isolated | $3282.59 | $1020.33 | 31.08% | 5.8 / 101.7 / 133.3 | 62.1% | 165 | 7 | 19 | 0 | 0 |
| isolated+interruptible | $2874.16 | $817.52 | 28.44% | 7.2 / 96.7 / 128.8 | 56.5% | 224 | 12 | 30 | 9 | 0 |

### shared: wait time and cost per team (minutes)

| team | jobs | p50 | p90 | p99 | max | started ≤10 min | gpu-hours | idle cost attributed | total cost |
|---|---|---|---|---|---|---|---|---|---|
| forecast | 63 | 0 | 5.6 | 23 | 23 | 98.4% | 166.85 | $143.04 | $321.53 |
| nlp | 80 | 0 | 7.8 | 23.6 | 23.6 | 91.3% | 365.65 | $218.80 | $612.29 |
| platform | 24 | 0 | 6.3 | 8.9 | 8.9 | 100% | 192.85 | $166.25 | $373.65 |
| speech | 56 | 5.3 | 10.3 | 21.3 | 21.3 | 89.3% | 985.6 | $176.28 | $1224.62 |
| vision | 255 | 35.1 | 111.6 | 125.3 | 126.1 | 40.8% | 381.4167 | $257.72 | $668.26 |

### isolated: wait time and cost per team (minutes)

| team | jobs | p50 | p90 | p99 | max | started ≤10 min | gpu-hours | idle cost attributed | total cost |
|---|---|---|---|---|---|---|---|---|---|
| forecast | 63 | 0 | 8 | 26.1 | 26.1 | 92.1% | 166.85 | $155.51 | $337.80 |
| nlp | 80 | 4.4 | 11.3 | 62.1 | 62.1 | 88.8% | 365.65 | $193.70 | $593.26 |
| platform | 24 | 0 | 12.1 | 67.5 | 67.5 | 87.5% | 192.85 | $207.87 | $422.40 |
| speech | 56 | 5.6 | 14.4 | 35.4 | 35.4 | 85.7% | 985.6 | $189.25 | $1239.02 |
| vision | 255 | 38.2 | 119 | 135.1 | 139 | 38.8% | 381.4167 | $274.00 | $690.11 |

### isolated+interruptible: wait time and cost per team (minutes)

| team | jobs | p50 | p90 | p99 | max | started ≤10 min | gpu-hours | idle cost attributed | total cost |
|---|---|---|---|---|---|---|---|---|---|
| forecast | 63 | 4.5 | 20.7 | 79.2 | 79.2 | 79.4% | 183.7417 | $125.95 | $273.48 |
| nlp | 80 | 5 | 15.2 | 26.3 | 26.3 | 85% | 365.65 | $137.69 | $514.97 |
| platform | 24 | 4.4 | 17.9 | 67.6 | 67.6 | 87.5% | 210.3561 | $216.96 | $419.12 |
| speech | 56 | 6.5 | 22.6 | 53.7 | 53.7 | 80.4% | 985.6 | $148.20 | $1099.56 |
| vision | 255 | 35 | 115.8 | 130 | 223 | 33.7% | 400.5792 | $188.72 | $567.03 |

