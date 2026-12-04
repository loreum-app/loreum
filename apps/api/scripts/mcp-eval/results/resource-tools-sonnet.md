# MCP evaluation results

- resource-tools-sonnet: 60 runs against http://localhost:4102 with claude-sonnet-5-5, started 2026-12-04T08:24:12.433Z

Token columns are means per run, summed over the run's requests to the agent model. Total input is uncached input plus cache reads plus cache writes. How it splits between them depends on whether an earlier run had already cached the same prompt prefix, so compare surfaces on total input. Call errors are tool results the client marked as errors.

| Task                            | Surface               | Passed | Mean calls | Mean call errors | Mean total input | Mean uncached input | Mean cache read | Mean cache write | Mean output | Mean wall (s) | Mean cost |
| ------------------------------- | --------------------- | ------ | ---------- | ---------------- | ---------------- | ------------------- | --------------- | ---------------- | ----------- | ------------- | --------- |
| add-characters-to-battle        | resource-tools-sonnet | 3/3    | 5.0        | 0.0              | 159,317          | 8                   | 142,164         | 17,145           | 873         | 8.2           | $0.092    |
| rename-with-other-name          | resource-tools-sonnet | 3/3    | 2.0        | 0.0              | 114,202          | 6                   | 112,038         | 2,158            | 270         | 4.7           | $0.023    |
| birth-death-statuses            | resource-tools-sonnet | 3/3    | 4.0        | 0.0              | 160,445          | 8                   | 153,868         | 6,569            | 922         | 8.6           | $0.051    |
| new-era-move-events             | resource-tools-sonnet | 3/3    | 4.3        | 0.0              | 136,140          | 7                   | 129,491         | 6,643            | 610         | 6.6           | $0.046    |
| delete-relationships-and-tag    | resource-tools-sonnet | 3/3    | 2.3        | 0.0              | 114,913          | 6                   | 112,823         | 2,083            | 395         | 5.4           | $0.024    |
| fix-lore-typo                   | resource-tools-sonnet | 3/3    | 3.0        | 0.0              | 152,842          | 8                   | 150,205         | 2,628            | 486         | 6.1           | $0.030    |
| add-chapter-and-scenes          | resource-tools-sonnet | 3/3    | 6.3        | 0.0              | 170,518          | 9                   | 166,729         | 3,780            | 766         | 7.6           | $0.039    |
| add-plot-points                 | resource-tools-sonnet | 3/3    | 4.0        | 0.0              | 115,844          | 6                   | 113,036         | 2,802            | 461         | 5.9           | $0.027    |
| tag-characters                  | resource-tools-sonnet | 3/3    | 3.7        | 0.0              | 132,374          | 7                   | 126,705         | 5,662            | 454         | 5.9           | $0.040    |
| org-membership                  | resource-tools-sonnet | 3/3    | 6.3        | 0.3              | 116,073          | 6                   | 112,990         | 3,077            | 625         | 6.4           | $0.030    |
| update-regions-and-significance | resource-tools-sonnet | 3/3    | 4.3        | 0.0              | 121,640          | 6                   | 114,869         | 6,766            | 552         | 5.8           | $0.044    |
| add-relationships               | resource-tools-sonnet | 3/3    | 7.0        | 0.0              | 117,247          | 6                   | 113,559         | 3,682            | 777         | 6.8           | $0.034    |
| events-with-statuses            | resource-tools-sonnet | 3/3    | 6.0        | 0.0              | 158,634          | 8                   | 152,941         | 5,685            | 723         | 7.6           | $0.045    |
| new-work-with-scenes            | resource-tools-sonnet | 3/3    | 2.7        | 0.0              | 139,779          | 7                   | 137,557         | 2,214            | 571         | 6.5           | $0.028    |
| records-described-loosely       | resource-tools-sonnet | 3/3    | 3.0        | 0.0              | 116,408          | 6                   | 112,991         | 3,412            | 419         | 5.4           | $0.029    |
| bulk-crew-from-table            | resource-tools-sonnet | 3/3    | 3.0        | 0.0              | 127,730          | 6                   | 115,776         | 11,948           | 2,444       | 16.4          | $0.084    |
| undo-a-mistake-and-redo         | resource-tools-sonnet | 3/3    | 5.0        | 0.0              | 159,558          | 8                   | 154,792         | 4,758            | 578         | 6.8           | $0.040    |
| record-a-death-without-deleting | resource-tools-sonnet | 3/3    | 6.0        | 0.0              | 155,567          | 8                   | 151,681         | 3,878            | 673         | 7.5           | $0.037    |
| delete-three-kinds              | resource-tools-sonnet | 3/3    | 5.3        | 0.0              | 167,858          | 9                   | 165,026         | 2,824            | 572         | 6.6           | $0.034    |
| retry-after-a-refused-name      | resource-tools-sonnet | 3/3    | 3.0        | 1.0              | 151,991          | 8                   | 150,055         | 1,928            | 480         | 6.3           | $0.028    |
| **All tasks**                   | resource-tools-sonnet | 60/60  | 4.3        | 0.1              | 139,454          | 7                   | 134,465         | 4,982            | 682         | 7.1           | $0.040    |
