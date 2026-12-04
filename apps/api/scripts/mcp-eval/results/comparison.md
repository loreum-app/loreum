# MCP evaluation: per-action tools (main) against resource tools

20 tasks, 3 runs each, per model. Main is origin/main at 8c4dc8e. Resource tools is this branch at c7659f6.

## claude-sonnet-5-5

| Task                            | Surface               | Passed | Mean calls | Mean call errors | Mean total input | Mean uncached input | Mean cache read | Mean cache write | Mean output | Mean wall (s) | Mean cost |
| ------------------------------- | --------------------- | ------ | ---------- | ---------------- | ---------------- | ------------------- | --------------- | ---------------- | ----------- | ------------- | --------- |
| add-characters-to-battle        | main-sonnet           | 3/3    | 4.3        | 0.3              | 180,361          | 9                   | 162,448         | 17,905           | 1,088       | 9.6           | $0.099    |
| add-characters-to-battle        | resource-tools-sonnet | 3/3    | 5.0        | 0.0              | 159,317          | 8                   | 142,164         | 17,145           | 873         | 8.2           | $0.092    |
| rename-with-other-name          | main-sonnet           | 3/3    | 2.0        | 0.0              | 120,032          | 6                   | 117,970         | 2,056            | 279         | 4.7           | $0.023    |
| rename-with-other-name          | resource-tools-sonnet | 3/3    | 2.0        | 0.0              | 114,202          | 6                   | 112,038         | 2,158            | 270         | 4.7           | $0.023    |
| birth-death-statuses            | main-sonnet           | 3/3    | 6.7        | 0.0              | 154,346          | 7                   | 147,738         | 6,600            | 1,192       | 9.4           | $0.053    |
| birth-death-statuses            | resource-tools-sonnet | 3/3    | 4.0        | 0.0              | 160,445          | 8                   | 153,868         | 6,569            | 922         | 8.6           | $0.051    |
| new-era-move-events             | main-sonnet           | 3/3    | 6.0        | 0.7              | 186,635          | 9                   | 179,622         | 7,004            | 866         | 8.3           | $0.055    |
| new-era-move-events             | resource-tools-sonnet | 3/3    | 4.3        | 0.0              | 136,140          | 7                   | 129,491         | 6,643            | 610         | 6.6           | $0.046    |
| delete-relationships-and-tag    | main-sonnet           | 3/3    | 3.0        | 0.0              | 120,802          | 6                   | 118,718         | 2,079            | 450         | 5.7           | $0.025    |
| delete-relationships-and-tag    | resource-tools-sonnet | 3/3    | 2.3        | 0.0              | 114,913          | 6                   | 112,823         | 2,083            | 395         | 5.4           | $0.024    |
| fix-lore-typo                   | main-sonnet           | 3/3    | 3.0        | 0.0              | 160,593          | 8                   | 158,087         | 2,497            | 472         | 6.2           | $0.031    |
| fix-lore-typo                   | resource-tools-sonnet | 3/3    | 3.0        | 0.0              | 152,842          | 8                   | 150,205         | 2,628            | 486         | 6.1           | $0.030    |
| add-chapter-and-scenes          | main-sonnet           | 3/3    | 8.3        | 0.0              | 207,330          | 10                  | 203,091         | 4,229            | 1,078       | 9.4           | $0.048    |
| add-chapter-and-scenes          | resource-tools-sonnet | 3/3    | 6.3        | 0.0              | 170,518          | 9                   | 166,729         | 3,780            | 766         | 7.6           | $0.039    |
| add-plot-points                 | main-sonnet           | 3/3    | 5.3        | 0.0              | 189,593          | 9                   | 186,791         | 2,793            | 576         | 7.0           | $0.036    |
| add-plot-points                 | resource-tools-sonnet | 3/3    | 4.0        | 0.0              | 115,844          | 6                   | 113,036         | 2,802            | 461         | 5.9           | $0.027    |
| tag-characters                  | main-sonnet           | 3/3    | 3.3        | 0.0              | 138,075          | 7                   | 132,736         | 5,332            | 511         | 6.2           | $0.040    |
| tag-characters                  | resource-tools-sonnet | 3/3    | 3.7        | 0.0              | 132,374          | 7                   | 126,705         | 5,662            | 454         | 5.9           | $0.040    |
| org-membership                  | main-sonnet           | 3/3    | 5.0        | 0.0              | 121,867          | 6                   | 118,925         | 2,936            | 625         | 6.9           | $0.030    |
| org-membership                  | resource-tools-sonnet | 3/3    | 6.3        | 0.3              | 116,073          | 6                   | 112,990         | 3,077            | 625         | 6.4           | $0.030    |
| update-regions-and-significance | main-sonnet           | 3/3    | 3.0        | 0.0              | 128,629          | 6                   | 121,367         | 7,256            | 590         | 7.4           | $0.047    |
| update-regions-and-significance | resource-tools-sonnet | 3/3    | 4.3        | 0.0              | 121,640          | 6                   | 114,869         | 6,766            | 552         | 5.8           | $0.044    |
| add-relationships               | main-sonnet           | 3/3    | 7.0        | 0.0              | 123,235          | 6                   | 119,506         | 3,723            | 753         | 6.8           | $0.034    |
| add-relationships               | resource-tools-sonnet | 3/3    | 7.0        | 0.0              | 117,247          | 6                   | 113,559         | 3,682            | 777         | 6.8           | $0.034    |
| events-with-statuses            | main-sonnet           | 3/3    | 7.0        | 0.0              | 152,791          | 7                   | 147,057         | 5,726            | 895         | 8.2           | $0.047    |
| events-with-statuses            | resource-tools-sonnet | 3/3    | 6.0        | 0.0              | 158,634          | 8                   | 152,941         | 5,685            | 723         | 7.6           | $0.045    |
| new-work-with-scenes            | main-sonnet           | 3/3    | 7.0        | 0.0              | 214,722          | 11                  | 212,303         | 2,408            | 790         | 8.6           | $0.039    |
| new-work-with-scenes            | resource-tools-sonnet | 3/3    | 2.7        | 0.0              | 139,779          | 7                   | 137,557         | 2,214            | 571         | 6.5           | $0.028    |
| records-described-loosely       | main-sonnet           | 3/3    | 3.7        | 0.0              | 122,796          | 6                   | 119,235         | 3,554            | 505         | 7.5           | $0.031    |
| records-described-loosely       | resource-tools-sonnet | 3/3    | 3.0        | 0.0              | 116,408          | 6                   | 112,991         | 3,412            | 419         | 5.4           | $0.029    |
| bulk-crew-from-table            | main-sonnet           | 3/3    | 3.0        | 0.0              | 134,941          | 6                   | 121,698         | 13,237           | 2,991       | 18.9          | $0.095    |
| bulk-crew-from-table            | resource-tools-sonnet | 3/3    | 3.0        | 0.0              | 127,730          | 6                   | 115,776         | 11,948           | 2,444       | 16.4          | $0.084    |
| undo-a-mistake-and-redo         | main-sonnet           | 3/3    | 5.7        | 0.0              | 171,668          | 8                   | 165,481         | 6,179            | 630         | 7.1           | $0.048    |
| undo-a-mistake-and-redo         | resource-tools-sonnet | 3/3    | 5.0        | 0.0              | 159,558          | 8                   | 154,792         | 4,758            | 578         | 6.8           | $0.040    |
| record-a-death-without-deleting | main-sonnet           | 3/3    | 5.0        | 0.0              | 163,035          | 8                   | 159,417         | 3,610            | 657         | 7.1           | $0.037    |
| record-a-death-without-deleting | resource-tools-sonnet | 3/3    | 6.0        | 0.0              | 155,567          | 8                   | 151,681         | 3,878            | 673         | 7.5           | $0.037    |
| delete-three-kinds              | main-sonnet           | 3/3    | 5.0        | 0.0              | 162,849          | 8                   | 160,047         | 2,794            | 580         | 6.7           | $0.033    |
| delete-three-kinds              | resource-tools-sonnet | 3/3    | 5.3        | 0.0              | 167,858          | 9                   | 165,026         | 2,824            | 572         | 6.6           | $0.034    |
| retry-after-a-refused-name      | main-sonnet           | 3/3    | 5.0        | 1.0              | 160,369          | 8                   | 158,422         | 1,939            | 576         | 6.7           | $0.029    |
| retry-after-a-refused-name      | resource-tools-sonnet | 3/3    | 3.0        | 1.0              | 151,991          | 8                   | 150,055         | 1,928            | 480         | 6.3           | $0.028    |
| **All tasks**                   | main-sonnet           | 60/60  | 4.9        | 0.1              | 155,733          | 8                   | 150,533         | 5,193            | 805         | 7.9           | $0.044    |
| **All tasks**                   | resource-tools-sonnet | 60/60  | 4.3        | 0.1              | 139,454          | 7                   | 134,465         | 4,982            | 682         | 7.1           | $0.040    |

## claude-haiku-5-5

| Task                            | Surface              | Passed | Mean calls | Mean call errors | Mean total input | Mean uncached input | Mean cache read | Mean cache write | Mean output | Mean wall (s) | Mean cost |
| ------------------------------- | -------------------- | ------ | ---------- | ---------------- | ---------------- | ------------------- | --------------- | ---------------- | ----------- | ------------- | --------- |
| add-characters-to-battle        | main-haiku           | 3/3    | 6.3        | 0.3              | 183,247          | 9                   | 164,444         | 18,794           | 2,025       | 12.4          | $0.006    |
| add-characters-to-battle        | resource-tools-haiku | 3/3    | 7.3        | 0.3              | 201,370          | 10                  | 184,105         | 17,256           | 1,561       | 11.1          | $0.006    |
| rename-with-other-name          | main-haiku           | 3/3    | 2.0        | 0.0              | 122,574          | 6                   | 120,448         | 2,120            | 507         | 6.3           | $0.002    |
| rename-with-other-name          | resource-tools-haiku | 3/3    | 2.7        | 0.0              | 117,763          | 6                   | 115,011         | 2,746            | 435         | 5.6           | $0.002    |
| birth-death-statuses            | main-haiku           | 3/3    | 6.0        | 0.0              | 164,923          | 7                   | 153,447         | 11,468           | 1,755       | 11.7          | $0.005    |
| birth-death-statuses            | resource-tools-haiku | 3/3    | 6.0        | 0.0              | 189,189          | 9                   | 178,160         | 11,021           | 1,523       | 10.1          | $0.005    |
| new-era-move-events             | main-haiku           | 3/3    | 4.0        | 0.0              | 131,256          | 6                   | 124,098         | 7,151            | 1,015       | 7.9           | $0.003    |
| new-era-move-events             | resource-tools-haiku | 3/3    | 5.0        | 0.0              | 168,009          | 8                   | 160,884         | 7,117            | 972         | 8.3           | $0.004    |
| delete-relationships-and-tag    | main-haiku           | 3/3    | 3.3        | 0.0              | 124,624          | 6                   | 121,786         | 2,833            | 637         | 5.8           | $0.002    |
| delete-relationships-and-tag    | resource-tools-haiku | 3/3    | 4.3        | 0.0              | 144,708          | 7                   | 141,981         | 2,720            | 719         | 6.7           | $0.002    |
| fix-lore-typo                   | main-haiku           | 3/3    | 3.0        | 0.0              | 164,584          | 8                   | 161,715         | 2,861            | 656         | 6.7           | $0.003    |
| fix-lore-typo                   | resource-tools-haiku | 3/3    | 2.0        | 0.0              | 117,456          | 6                   | 114,777         | 2,673            | 658         | 6.3           | $0.002    |
| add-chapter-and-scenes          | main-haiku           | 2/3    | 6.3        | 0.0              | 172,667          | 8                   | 167,101         | 5,558            | 1,298       | 10.3          | $0.003    |
| add-chapter-and-scenes          | resource-tools-haiku | 3/3    | 9.3        | 1.3              | 230,570          | 11                  | 225,223         | 5,335            | 1,395       | 10.4          | $0.004    |
| add-plot-points                 | main-haiku           | 3/3    | 4.3        | 0.0              | 138,543          | 7                   | 135,336         | 3,201            | 754         | 7.1           | $0.002    |
| add-plot-points                 | resource-tools-haiku | 3/3    | 6.0        | 1.0              | 198,772          | 10                  | 195,066         | 3,696            | 817         | 8.6           | $0.003    |
| tag-characters                  | main-haiku           | 3/3    | 4.3        | 0.0              | 127,155          | 6                   | 121,562         | 5,587            | 827         | 7.0           | $0.003    |
| tag-characters                  | resource-tools-haiku | 3/3    | 4.3        | 0.0              | 122,029          | 6                   | 116,073         | 5,951            | 747         | 7.0           | $0.003    |
| org-membership                  | main-haiku           | 3/3    | 6.0        | 0.0              | 168,624          | 8                   | 164,402         | 4,214            | 752         | 7.4           | $0.003    |
| org-membership                  | resource-tools-haiku | 3/3    | 7.0        | 0.0              | 161,021          | 8                   | 156,458         | 4,555            | 862         | 7.6           | $0.003    |
| update-regions-and-significance | main-haiku           | 3/3    | 5.3        | 0.0              | 133,808          | 6                   | 125,091         | 8,711            | 804         | 6.7           | $0.003    |
| update-regions-and-significance | resource-tools-haiku | 3/3    | 5.7        | 0.0              | 124,827          | 6                   | 117,593         | 7,228            | 849         | 6.6           | $0.003    |
| add-relationships               | main-haiku           | 3/3    | 7.0        | 0.0              | 126,088          | 6                   | 122,049         | 4,034            | 1,058       | 7.3           | $0.003    |
| add-relationships               | resource-tools-haiku | 3/3    | 8.0        | 0.0              | 134,987          | 7                   | 130,256         | 4,724            | 1,264       | 8.2           | $0.003    |
| events-with-statuses            | main-haiku           | 3/3    | 8.0        | 0.0              | 180,297          | 8                   | 168,868         | 11,421           | 1,473       | 10.0          | $0.005    |
| events-with-statuses            | resource-tools-haiku | 3/3    | 8.3        | 0.0              | 189,693          | 9                   | 178,706         | 10,979           | 1,426       | 10.2          | $0.005    |
| new-work-with-scenes            | main-haiku           | 1/3    | 2.7        | 0.0              | 124,016          | 6                   | 120,956         | 3,053            | 948         | 7.3           | $0.002    |
| new-work-with-scenes            | resource-tools-haiku | 3/3    | 5.3        | 0.3              | 198,000          | 10                  | 194,525         | 3,466            | 945         | 8.3           | $0.003    |
| records-described-loosely       | main-haiku           | 3/3    | 4.0        | 0.0              | 124,310          | 6                   | 121,170         | 3,134            | 680         | 6.1           | $0.002    |
| records-described-loosely       | resource-tools-haiku | 3/3    | 6.0        | 0.0              | 146,100          | 7                   | 142,087         | 4,005            | 844         | 7.5           | $0.003    |
| bulk-crew-from-table            | main-haiku           | 3/3    | 3.0        | 0.0              | 138,078          | 6                   | 124,339         | 13,733           | 3,228       | 14.9          | $0.006    |
| bulk-crew-from-table            | resource-tools-haiku | 3/3    | 3.7        | 0.0              | 131,108          | 6                   | 118,616         | 12,486           | 2,584       | 12.9          | $0.005    |
| undo-a-mistake-and-redo         | main-haiku           | 3/3    | 6.0        | 0.3              | 190,633          | 9                   | 184,041         | 6,584            | 922         | 7.9           | $0.004    |
| undo-a-mistake-and-redo         | resource-tools-haiku | 3/3    | 6.0        | 0.0              | 177,795          | 9                   | 172,557         | 5,229            | 887         | 7.7           | $0.003    |
| record-a-death-without-deleting | main-haiku           | 3/3    | 7.7        | 0.0              | 198,763          | 9                   | 193,412         | 5,342            | 1,262       | 9.7           | $0.004    |
| record-a-death-without-deleting | resource-tools-haiku | 3/3    | 8.0        | 0.0              | 161,021          | 8                   | 155,849         | 5,164            | 1,293       | 9.3           | $0.003    |
| delete-three-kinds              | main-haiku           | 3/3    | 5.0        | 0.0              | 166,751          | 8                   | 163,648         | 3,096            | 854         | 7.8           | $0.003    |
| delete-three-kinds              | resource-tools-haiku | 3/3    | 5.0        | 0.0              | 158,901          | 8                   | 155,825         | 3,068            | 743         | 7.1           | $0.003    |
| retry-after-a-refused-name      | main-haiku           | 3/3    | 7.0        | 1.0              | 194,091          | 9                   | 190,856         | 3,225            | 1,170       | 9.2           | $0.003    |
| retry-after-a-refused-name      | resource-tools-haiku | 3/3    | 6.3        | 1.3              | 170,218          | 9                   | 167,555         | 2,654            | 1,117       | 8.5           | $0.003    |
| **All tasks**                   | main-haiku           | 57/60  | 5.1        | 0.1              | 153,752          | 7                   | 147,438         | 6,306            | 1,131       | 8.5           | $0.003    |
| **All tasks**                   | resource-tools-haiku | 60/60  | 5.8        | 0.2              | 162,177          | 8                   | 156,065         | 6,104            | 1,082       | 8.4           | $0.003    |

## Failed runs

- main-haiku new-work-with-scenes #1: new chapters: expected [Ashes #2, Embers #1], got [Ashes #1, Embers #0]; new scenes in order: expected [Ashes 1: Count of the Dead, Ashes 2: A Lantern Relit, Embers 1: The Signal Fails, Embers 2: Odo's Vigil], got [Ashes 0: Count of the Dead, Ashes 1: A Lantern Relit, Embers 0: The Signal Fails, Embers 1: Odo's Vigil]
- main-haiku add-chapter-and-scenes #2: new chapters: expected [The Reckoning at Kestrel #3], got [The Reckoning at Kestrel #2]
- main-haiku new-work-with-scenes #2: new chapters: expected [Ashes #2, Embers #1], got [Ashes #1, Embers #0]; new scenes in order: expected [Ashes 1: Count of the Dead, Ashes 2: A Lantern Relit, Embers 1: The Signal Fails, Embers 2: Odo's Vigil], got [Ashes 0: Count of the Dead, Ashes 1: A Lantern Relit, Embers 0: The Signal Fails, Embers 1: Odo's Vigil]

Token columns are means per run, summed over the run's requests to the agent model. Total input is uncached input plus cache reads plus cache writes. How it splits between them depends on whether an earlier run had already cached the same prompt prefix, so compare surfaces on total input. Call errors are tool results the client marked as errors.
