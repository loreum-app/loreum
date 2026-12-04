# MCP evaluation results

- resource-tools-haiku: 60 runs against http://localhost:4105 with claude-haiku-5-5, started 2026-12-04T08:24:33.826Z

Token columns are means per run, summed over the run's requests to the agent model. Total input is uncached input plus cache reads plus cache writes. How it splits between them depends on whether an earlier run had already cached the same prompt prefix, so compare surfaces on total input. Call errors are tool results the client marked as errors.

| Task                            | Surface              | Passed | Mean calls | Mean call errors | Mean total input | Mean uncached input | Mean cache read | Mean cache write | Mean output | Mean wall (s) | Mean cost |
| ------------------------------- | -------------------- | ------ | ---------- | ---------------- | ---------------- | ------------------- | --------------- | ---------------- | ----------- | ------------- | --------- |
| add-characters-to-battle        | resource-tools-haiku | 3/3    | 7.3        | 0.3              | 201,370          | 10                  | 184,105         | 17,256           | 1,561       | 11.1          | $0.006    |
| rename-with-other-name          | resource-tools-haiku | 3/3    | 2.7        | 0.0              | 117,763          | 6                   | 115,011         | 2,746            | 435         | 5.6           | $0.002    |
| birth-death-statuses            | resource-tools-haiku | 3/3    | 6.0        | 0.0              | 189,189          | 9                   | 178,160         | 11,021           | 1,523       | 10.1          | $0.005    |
| new-era-move-events             | resource-tools-haiku | 3/3    | 5.0        | 0.0              | 168,009          | 8                   | 160,884         | 7,117            | 972         | 8.3           | $0.004    |
| delete-relationships-and-tag    | resource-tools-haiku | 3/3    | 4.3        | 0.0              | 144,708          | 7                   | 141,981         | 2,720            | 719         | 6.7           | $0.002    |
| fix-lore-typo                   | resource-tools-haiku | 3/3    | 2.0        | 0.0              | 117,456          | 6                   | 114,777         | 2,673            | 658         | 6.3           | $0.002    |
| add-chapter-and-scenes          | resource-tools-haiku | 3/3    | 9.3        | 1.3              | 230,570          | 11                  | 225,223         | 5,335            | 1,395       | 10.4          | $0.004    |
| add-plot-points                 | resource-tools-haiku | 3/3    | 6.0        | 1.0              | 198,772          | 10                  | 195,066         | 3,696            | 817         | 8.6           | $0.003    |
| tag-characters                  | resource-tools-haiku | 3/3    | 4.3        | 0.0              | 122,029          | 6                   | 116,073         | 5,951            | 747         | 7.0           | $0.003    |
| org-membership                  | resource-tools-haiku | 3/3    | 7.0        | 0.0              | 161,021          | 8                   | 156,458         | 4,555            | 862         | 7.6           | $0.003    |
| update-regions-and-significance | resource-tools-haiku | 3/3    | 5.7        | 0.0              | 124,827          | 6                   | 117,593         | 7,228            | 849         | 6.6           | $0.003    |
| add-relationships               | resource-tools-haiku | 3/3    | 8.0        | 0.0              | 134,987          | 7                   | 130,256         | 4,724            | 1,264       | 8.2           | $0.003    |
| events-with-statuses            | resource-tools-haiku | 3/3    | 8.3        | 0.0              | 189,693          | 9                   | 178,706         | 10,979           | 1,426       | 10.2          | $0.005    |
| new-work-with-scenes            | resource-tools-haiku | 3/3    | 5.3        | 0.3              | 198,000          | 10                  | 194,525         | 3,466            | 945         | 8.3           | $0.003    |
| records-described-loosely       | resource-tools-haiku | 3/3    | 6.0        | 0.0              | 146,100          | 7                   | 142,087         | 4,005            | 844         | 7.5           | $0.003    |
| bulk-crew-from-table            | resource-tools-haiku | 3/3    | 3.7        | 0.0              | 131,108          | 6                   | 118,616         | 12,486           | 2,584       | 12.9          | $0.005    |
| undo-a-mistake-and-redo         | resource-tools-haiku | 3/3    | 6.0        | 0.0              | 177,795          | 9                   | 172,557         | 5,229            | 887         | 7.7           | $0.003    |
| record-a-death-without-deleting | resource-tools-haiku | 3/3    | 8.0        | 0.0              | 161,021          | 8                   | 155,849         | 5,164            | 1,293       | 9.3           | $0.003    |
| delete-three-kinds              | resource-tools-haiku | 3/3    | 5.0        | 0.0              | 158,901          | 8                   | 155,825         | 3,068            | 743         | 7.1           | $0.003    |
| retry-after-a-refused-name      | resource-tools-haiku | 3/3    | 6.3        | 1.3              | 170,218          | 9                   | 167,555         | 2,654            | 1,117       | 8.5           | $0.003    |
| **All tasks**                   | resource-tools-haiku | 60/60  | 5.8        | 0.2              | 162,177          | 8                   | 156,065         | 6,104            | 1,082       | 8.4           | $0.003    |
