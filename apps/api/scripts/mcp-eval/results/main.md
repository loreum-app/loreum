# MCP evaluation results

- main: 36 runs against http://localhost:4101 with claude-sonnet-5-5, started 2026-12-04T05:58:45.987Z

Token columns are means per run, summed over the run's requests to the agent model. Total input is uncached input plus cache reads plus cache writes. How it splits between them depends on whether an earlier run had already cached the same prompt prefix, so compare surfaces on total input. Call errors are tool results the client marked as errors.

| Task                            | Surface | Passed | Mean calls | Mean call errors | Mean total input | Mean uncached input | Mean cache read | Mean cache write | Mean output | Mean wall (s) | Mean cost |
| ------------------------------- | ------- | ------ | ---------- | ---------------- | ---------------- | ------------------- | --------------- | ---------------- | ----------- | ------------- | --------- |
| add-characters-to-battle        | main    | 3/3    | 4.0        | 0.0              | 166,153          | 8                   | 161,334         | 4,812            | 909         | 9.4           | $0.044    |
| rename-with-other-name          | main    | 3/3    | 2.0        | 0.0              | 120,035          | 6                   | 118,084         | 1,945            | 276         | 5.1           | $0.022    |
| birth-death-statuses            | main    | 3/3    | 5.0        | 0.0              | 154,649          | 7                   | 148,009         | 6,633            | 1,101       | 9.6           | $0.052    |
| new-era-move-events             | main    | 3/3    | 5.0        | 0.3              | 172,063          | 8                   | 165,271         | 6,784            | 879         | 8.7           | $0.052    |
| delete-relationships-and-tag    | main    | 3/3    | 3.0        | 0.0              | 120,777          | 6                   | 118,827         | 1,944            | 439         | 5.9           | $0.024    |
| fix-lore-typo                   | main    | 3/3    | 3.0        | 0.0              | 160,611          | 8                   | 158,210         | 2,393            | 479         | 6.5           | $0.030    |
| add-chapter-and-scenes          | main    | 3/3    | 8.3        | 0.0              | 193,450          | 9                   | 189,458         | 3,983            | 1,068       | 10.6          | $0.046    |
| add-plot-points                 | main    | 3/3    | 5.0        | 0.0              | 189,542          | 9                   | 186,873         | 2,659            | 559         | 7.3           | $0.035    |
| tag-characters                  | main    | 3/3    | 2.7        | 0.0              | 124,293          | 6                   | 119,116         | 5,171            | 498         | 6.3           | $0.038    |
| org-membership                  | main    | 3/3    | 5.0        | 0.0              | 121,858          | 6                   | 119,039         | 2,813            | 616         | 6.6           | $0.029    |
| update-regions-and-significance | main    | 3/3    | 3.0        | 0.0              | 128,629          | 6                   | 121,485         | 7,138            | 613         | 6.8           | $0.047    |
| add-relationships               | main    | 3/3    | 8.0        | 0.3              | 137,238          | 7                   | 133,476         | 3,755            | 944         | 8.4           | $0.038    |
| **All tasks**                   | main    | 36/36  | 4.5        | 0.1              | 149,108          | 7                   | 144,932         | 4,169            | 698         | 7.6           | $0.038    |
