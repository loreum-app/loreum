# Tool surface size: resource-tools

37 tools add 35,378 prompt tokens (claude-sonnet-5-5), measured as the difference between a trivial run with the server and one without it. Write tools: 29,981 tokens. Read tools: 5,397 tokens. Per-tool tokens share the total out by definition length.

| Tool                              | Access | Characters | Tokens (est.) |
| --------------------------------- | ------ | ---------- | ------------- |
| `get_project`                     | read   | 293        | 115           |
| `search_project`                  | read   | 828        | 324           |
| `get_entity_types`                | read   | 340        | 133           |
| `get_built_in_types`              | read   | 311        | 122           |
| `list_tags`                       | read   | 225        | 88            |
| `search`                          | read   | 412        | 161           |
| `fetch`                           | read   | 387        | 151           |
| `get_entity_type_deletion_impact` | read   | 496        | 194           |
| `get_style_guide`                 | read   | 337        | 132           |
| `list_entities`                   | read   | 618        | 242           |
| `get_entity`                      | read   | 1,514      | 592           |
| `get_entity_field_schema`         | read   | 530        | 207           |
| `upload_image`                    | write  | 886        | 346           |
| `list_relationships`              | read   | 480        | 188           |
| `list_lore_categories`            | read   | 272        | 106           |
| `list_lore_articles`              | read   | 614        | 240           |
| `get_lore_article`                | read   | 533        | 208           |
| `get_timeline`                    | read   | 753        | 294           |
| `get_timeline_event`              | read   | 569        | 222           |
| `list_eras`                       | read   | 241        | 94            |
| `get_storyboard`                  | read   | 357        | 140           |
| `get_plotline`                    | read   | 426        | 167           |
| `get_work`                        | read   | 481        | 188           |
| `list_scenes`                     | read   | 505        | 197           |
| `get_scene_manuscript`            | read   | 871        | 341           |
| `list_history`                    | read   | 1,409      | 551           |
| `undo_change`                     | write  | 1,009      | 394           |
| `entities`                        | write  | 19,341     | 7,561         |
| `relationships`                   | write  | 2,706      | 1,058         |
| `timeline`                        | write  | 8,004      | 3,129         |
| `lore`                            | write  | 5,829      | 2,279         |
| `story`                           | write  | 12,609     | 4,929         |
| `tags`                            | write  | 2,262      | 884           |
| `entity_types`                    | write  | 9,667      | 3,779         |
| `gallery`                         | write  | 4,972      | 1,944         |
| `world`                           | write  | 5,882      | 2,300         |
| `delete`                          | write  | 3,525      | 1,378         |
