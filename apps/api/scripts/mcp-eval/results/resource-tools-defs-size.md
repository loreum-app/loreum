# Tool surface size: resource-tools-defs

37 tools add 36,785 prompt tokens (claude-sonnet-5-5), measured as the difference between a trivial run with the server and one without it. Write tools: 30,925 tokens. Read tools: 5,860 tokens. Per-tool tokens share the total out by definition length.

| Tool                              | Access | Characters | Tokens (est.) |
| --------------------------------- | ------ | ---------- | ------------- |
| `get_project`                     | read   | 293        | 124           |
| `search_project`                  | read   | 828        | 352           |
| `get_entity_types`                | read   | 340        | 144           |
| `get_built_in_types`              | read   | 311        | 132           |
| `list_tags`                       | read   | 225        | 96            |
| `search`                          | read   | 412        | 175           |
| `fetch`                           | read   | 387        | 164           |
| `get_entity_type_deletion_impact` | read   | 496        | 211           |
| `get_style_guide`                 | read   | 337        | 143           |
| `list_entities`                   | read   | 618        | 262           |
| `get_entity`                      | read   | 1,514      | 643           |
| `get_entity_field_schema`         | read   | 530        | 225           |
| `upload_image`                    | write  | 886        | 376           |
| `list_relationships`              | read   | 480        | 204           |
| `list_lore_categories`            | read   | 272        | 115           |
| `list_lore_articles`              | read   | 614        | 261           |
| `get_lore_article`                | read   | 533        | 226           |
| `get_timeline`                    | read   | 753        | 320           |
| `get_timeline_event`              | read   | 569        | 242           |
| `list_eras`                       | read   | 241        | 102           |
| `get_storyboard`                  | read   | 357        | 152           |
| `get_plotline`                    | read   | 426        | 181           |
| `get_work`                        | read   | 481        | 204           |
| `list_scenes`                     | read   | 505        | 214           |
| `get_scene_manuscript`            | read   | 871        | 370           |
| `list_history`                    | read   | 1,409      | 598           |
| `undo_change`                     | write  | 1,009      | 428           |
| `entities`                        | write  | 13,277     | 5,636         |
| `relationships`                   | write  | 2,947      | 1,251         |
| `timeline`                        | write  | 8,714      | 3,699         |
| `lore`                            | write  | 6,446      | 2,736         |
| `story`                           | write  | 14,345     | 6,090         |
| `tags`                            | write  | 2,482      | 1,054         |
| `entity_types`                    | write  | 7,111      | 3,019         |
| `gallery`                         | write  | 4,992      | 2,119         |
| `world`                           | write  | 6,818      | 2,894         |
| `delete`                          | write  | 3,822      | 1,623         |
