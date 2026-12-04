# MCP evaluation results

- main-sonnet: 60 runs against http://localhost:4101 with claude-sonnet-5-5, started 2026-12-04T07:40:17.146Z

Token columns are means per run, summed over the run's requests to the agent model. Total input is uncached input plus cache reads plus cache writes. How it splits between them depends on whether an earlier run had already cached the same prompt prefix, so compare surfaces on total input. Call errors are tool results the client marked as errors.

| Task                            | Surface     | Passed | Mean calls | Mean call errors | Mean total input | Mean uncached input | Mean cache read | Mean cache write | Mean output | Mean wall (s) | Mean cost |
| ------------------------------- | ----------- | ------ | ---------- | ---------------- | ---------------- | ------------------- | --------------- | ---------------- | ----------- | ------------- | --------- |
| add-characters-to-battle        | main-sonnet | 3/3    | 4.3        | 0.3              | 180,361          | 9                   | 162,448         | 17,905           | 1,088       | 9.6           | $0.099    |
| rename-with-other-name          | main-sonnet | 3/3    | 2.0        | 0.0              | 120,032          | 6                   | 117,970         | 2,056            | 279         | 4.7           | $0.023    |
| birth-death-statuses            | main-sonnet | 3/3    | 6.7        | 0.0              | 154,346          | 7                   | 147,738         | 6,600            | 1,192       | 9.4           | $0.053    |
| new-era-move-events             | main-sonnet | 3/3    | 6.0        | 0.7              | 186,635          | 9                   | 179,622         | 7,004            | 866         | 8.3           | $0.055    |
| delete-relationships-and-tag    | main-sonnet | 3/3    | 3.0        | 0.0              | 120,802          | 6                   | 118,718         | 2,079            | 450         | 5.7           | $0.025    |
| fix-lore-typo                   | main-sonnet | 3/3    | 3.0        | 0.0              | 160,593          | 8                   | 158,087         | 2,497            | 472         | 6.2           | $0.031    |
| add-chapter-and-scenes          | main-sonnet | 3/3    | 8.3        | 0.0              | 207,330          | 10                  | 203,091         | 4,229            | 1,078       | 9.4           | $0.048    |
| add-plot-points                 | main-sonnet | 3/3    | 5.3        | 0.0              | 189,593          | 9                   | 186,791         | 2,793            | 576         | 7.0           | $0.036    |
| tag-characters                  | main-sonnet | 3/3    | 3.3        | 0.0              | 138,075          | 7                   | 132,736         | 5,332            | 511         | 6.2           | $0.040    |
| org-membership                  | main-sonnet | 3/3    | 5.0        | 0.0              | 121,867          | 6                   | 118,925         | 2,936            | 625         | 6.9           | $0.030    |
| update-regions-and-significance | main-sonnet | 3/3    | 3.0        | 0.0              | 128,629          | 6                   | 121,367         | 7,256            | 590         | 7.4           | $0.047    |
| add-relationships               | main-sonnet | 3/3    | 7.0        | 0.0              | 123,235          | 6                   | 119,506         | 3,723            | 753         | 6.8           | $0.034    |
| events-with-statuses            | main-sonnet | 3/3    | 7.0        | 0.0              | 152,791          | 7                   | 147,057         | 5,726            | 895         | 8.2           | $0.047    |
| new-work-with-scenes            | main-sonnet | 3/3    | 7.0        | 0.0              | 214,722          | 11                  | 212,303         | 2,408            | 790         | 8.6           | $0.039    |
| records-described-loosely       | main-sonnet | 3/3    | 3.7        | 0.0              | 122,796          | 6                   | 119,235         | 3,554            | 505         | 7.5           | $0.031    |
| bulk-crew-from-table            | main-sonnet | 3/3    | 3.0        | 0.0              | 134,941          | 6                   | 121,698         | 13,237           | 2,991       | 18.9          | $0.095    |
| undo-a-mistake-and-redo         | main-sonnet | 3/3    | 5.7        | 0.0              | 171,668          | 8                   | 165,481         | 6,179            | 630         | 7.1           | $0.048    |
| record-a-death-without-deleting | main-sonnet | 3/3    | 5.0        | 0.0              | 163,035          | 8                   | 159,417         | 3,610            | 657         | 7.1           | $0.037    |
| delete-three-kinds              | main-sonnet | 3/3    | 5.0        | 0.0              | 162,849          | 8                   | 160,047         | 2,794            | 580         | 6.7           | $0.033    |
| retry-after-a-refused-name      | main-sonnet | 3/3    | 5.0        | 1.0              | 160,369          | 8                   | 158,422         | 1,939            | 576         | 6.7           | $0.029    |
| **All tasks**                   | main-sonnet | 60/60  | 4.9        | 0.1              | 155,733          | 8                   | 150,533         | 5,193            | 805         | 7.9           | $0.044    |
