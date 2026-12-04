# Tool surface size: resource-tools

37 tools add 33,766 prompt tokens (claude-sonnet-5-5), measured as the difference between a trivial run with the server and one without it. Write tools: 28,293 tokens. Read tools: 5,472 tokens. Per-tool tokens share the total out by definition length.

| Tool                              | Access | Characters | Tokens (est.) |
| --------------------------------- | ------ | ---------- | ------------- |
| `get_project`                     | read   | 293        | 116           |
| `search_project`                  | read   | 828        | 328           |
| `get_entity_types`                | read   | 340        | 135           |
| `get_built_in_types`              | read   | 311        | 123           |
| `list_tags`                       | read   | 225        | 89            |
| `search`                          | read   | 412        | 163           |
| `fetch`                           | read   | 387        | 153           |
| `get_entity_type_deletion_impact` | read   | 496        | 197           |
| `get_style_guide`                 | read   | 337        | 134           |
| `list_entities`                   | read   | 618        | 245           |
| `get_entity`                      | read   | 1,514      | 600           |
| `get_entity_field_schema`         | read   | 530        | 210           |
| `upload_image`                    | write  | 886        | 351           |
| `list_relationships`              | read   | 480        | 190           |
| `list_lore_categories`            | read   | 272        | 108           |
| `list_lore_articles`              | read   | 614        | 243           |
| `get_lore_article`                | read   | 533        | 211           |
| `get_timeline`                    | read   | 753        | 299           |
| `get_timeline_event`              | read   | 569        | 226           |
| `list_eras`                       | read   | 241        | 96            |
| `get_storyboard`                  | read   | 357        | 142           |
| `get_plotline`                    | read   | 426        | 169           |
| `get_work`                        | read   | 481        | 191           |
| `list_scenes`                     | read   | 505        | 200           |
| `get_scene_manuscript`            | read   | 871        | 345           |
| `list_history`                    | read   | 1,409      | 559           |
| `undo_change`                     | write  | 1,009      | 400           |
| `entities`                        | write  | 18,798     | 7,454         |
| `relationships`                   | write  | 2,294      | 910           |
| `timeline`                        | write  | 7,581      | 3,006         |
| `lore`                            | write  | 5,241      | 2,078         |
| `story`                           | write  | 11,816     | 4,686         |
| `tags`                            | write  | 1,735      | 688           |
| `entity_types`                    | write  | 9,108      | 3,612         |
| `gallery`                         | write  | 4,544      | 1,802         |
| `world`                           | write  | 5,386      | 2,136         |
| `delete`                          | write  | 2,950      | 1,170         |
