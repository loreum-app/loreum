# MCP evaluation results

- main-haiku: 60 runs against http://localhost:4104 with claude-haiku-5-5, started 2026-12-04T07:41:22.629Z

Token columns are means per run, summed over the run's requests to the agent model. Total input is uncached input plus cache reads plus cache writes. How it splits between them depends on whether an earlier run had already cached the same prompt prefix, so compare surfaces on total input. Call errors are tool results the client marked as errors.

| Task                            | Surface    | Passed | Mean calls | Mean call errors | Mean total input | Mean uncached input | Mean cache read | Mean cache write | Mean output | Mean wall (s) | Mean cost |
| ------------------------------- | ---------- | ------ | ---------- | ---------------- | ---------------- | ------------------- | --------------- | ---------------- | ----------- | ------------- | --------- |
| add-characters-to-battle        | main-haiku | 3/3    | 6.3        | 0.3              | 183,247          | 9                   | 164,444         | 18,794           | 2,025       | 12.4          | $0.006    |
| rename-with-other-name          | main-haiku | 3/3    | 2.0        | 0.0              | 122,574          | 6                   | 120,448         | 2,120            | 507         | 6.3           | $0.002    |
| birth-death-statuses            | main-haiku | 3/3    | 6.0        | 0.0              | 164,923          | 7                   | 153,447         | 11,468           | 1,755       | 11.7          | $0.005    |
| new-era-move-events             | main-haiku | 3/3    | 4.0        | 0.0              | 131,256          | 6                   | 124,098         | 7,151            | 1,015       | 7.9           | $0.003    |
| delete-relationships-and-tag    | main-haiku | 3/3    | 3.3        | 0.0              | 124,624          | 6                   | 121,786         | 2,833            | 637         | 5.8           | $0.002    |
| fix-lore-typo                   | main-haiku | 3/3    | 3.0        | 0.0              | 164,584          | 8                   | 161,715         | 2,861            | 656         | 6.7           | $0.003    |
| add-chapter-and-scenes          | main-haiku | 2/3    | 6.3        | 0.0              | 172,667          | 8                   | 167,101         | 5,558            | 1,298       | 10.3          | $0.003    |
| add-plot-points                 | main-haiku | 3/3    | 4.3        | 0.0              | 138,543          | 7                   | 135,336         | 3,201            | 754         | 7.1           | $0.002    |
| tag-characters                  | main-haiku | 3/3    | 4.3        | 0.0              | 127,155          | 6                   | 121,562         | 5,587            | 827         | 7.0           | $0.003    |
| org-membership                  | main-haiku | 3/3    | 6.0        | 0.0              | 168,624          | 8                   | 164,402         | 4,214            | 752         | 7.4           | $0.003    |
| update-regions-and-significance | main-haiku | 3/3    | 5.3        | 0.0              | 133,808          | 6                   | 125,091         | 8,711            | 804         | 6.7           | $0.003    |
| add-relationships               | main-haiku | 3/3    | 7.0        | 0.0              | 126,088          | 6                   | 122,049         | 4,034            | 1,058       | 7.3           | $0.003    |
| events-with-statuses            | main-haiku | 3/3    | 8.0        | 0.0              | 180,297          | 8                   | 168,868         | 11,421           | 1,473       | 10.0          | $0.005    |
| new-work-with-scenes            | main-haiku | 1/3    | 2.7        | 0.0              | 124,016          | 6                   | 120,956         | 3,053            | 948         | 7.3           | $0.002    |
| records-described-loosely       | main-haiku | 3/3    | 4.0        | 0.0              | 124,310          | 6                   | 121,170         | 3,134            | 680         | 6.1           | $0.002    |
| bulk-crew-from-table            | main-haiku | 3/3    | 3.0        | 0.0              | 138,078          | 6                   | 124,339         | 13,733           | 3,228       | 14.9          | $0.006    |
| undo-a-mistake-and-redo         | main-haiku | 3/3    | 6.0        | 0.3              | 190,633          | 9                   | 184,041         | 6,584            | 922         | 7.9           | $0.004    |
| record-a-death-without-deleting | main-haiku | 3/3    | 7.7        | 0.0              | 198,763          | 9                   | 193,412         | 5,342            | 1,262       | 9.7           | $0.004    |
| delete-three-kinds              | main-haiku | 3/3    | 5.0        | 0.0              | 166,751          | 8                   | 163,648         | 3,096            | 854         | 7.8           | $0.003    |
| retry-after-a-refused-name      | main-haiku | 3/3    | 7.0        | 1.0              | 194,091          | 9                   | 190,856         | 3,225            | 1,170       | 9.2           | $0.003    |
| **All tasks**                   | main-haiku | 57/60  | 5.1        | 0.1              | 153,752          | 7                   | 147,438         | 6,306            | 1,131       | 8.5           | $0.003    |

## Failed runs

- main-haiku new-work-with-scenes #1: new chapters: expected [Ashes #2, Embers #1], got [Ashes #1, Embers #0]; new scenes in order: expected [Ashes 1: Count of the Dead, Ashes 2: A Lantern Relit, Embers 1: The Signal Fails, Embers 2: Odo's Vigil], got [Ashes 0: Count of the Dead, Ashes 1: A Lantern Relit, Embers 0: The Signal Fails, Embers 1: Odo's Vigil]
- main-haiku add-chapter-and-scenes #2: new chapters: expected [The Reckoning at Kestrel #3], got [The Reckoning at Kestrel #2]
- main-haiku new-work-with-scenes #2: new chapters: expected [Ashes #2, Embers #1], got [Ashes #1, Embers #0]; new scenes in order: expected [Ashes 1: Count of the Dead, Ashes 2: A Lantern Relit, Embers 1: The Signal Fails, Embers 2: Odo's Vigil], got [Ashes 0: Count of the Dead, Ashes 1: A Lantern Relit, Embers 0: The Signal Fails, Embers 1: Odo's Vigil]
