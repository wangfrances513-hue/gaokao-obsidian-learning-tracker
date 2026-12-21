# Choose a subject template

Start with the learning target. A knowledge point holds a concept or method. A problem case holds a particular question, response or error. Use the plugin to create the item and keep its generated subject, folder and ID. The built-in folder names and metadata values use Chinese. Do not translate them in frontmatter.

| Subject | Template ID | Use for | Entity type |
| --- | --- | --- | --- |
| Mathematics | `math_concept` | Concept | `knowledge_point` |
| Mathematics | `math_method` | Method or model | `knowledge_point` |
| Mathematics | `math_problem` | Worked problem | `problem_case` |
| Physics | `physics_model` | Model | `knowledge_point` |
| Physics | `physics_problem` | Worked problem | `problem_case` |
| Chemistry | `chemistry_knowledge` | Concept | `knowledge_point` |
| Chemistry | `chemistry_reaction_experiment` | Reaction or experiment | `knowledge_point` |
| Chemistry | `chemistry_problem_error` | Problem or error | `problem_case` |
| Biology | `biology_concept_mechanism` | Concept or mechanism | `knowledge_point` |
| Biology | `biology_experiment_figure` | Experiment or figure | `knowledge_point` |
| Biology | `biology_problem_answer` | Problem or written response | `problem_case` |
| English | `english_reading_error` | Reading error | `problem_case` |
| English | `english_grammar_writing_expression` | Grammar or expression | `knowledge_point` |
| English | `english_manual_aim_signal` | Manual vocabulary signal | `knowledge_point` |
| Chinese | `chinese_reading_language` | Reading and language | `knowledge_point` |
| Chinese | `chinese_method_answer` | Response method | `knowledge_point` |
| Chinese | `chinese_essay_material` | Essay material | `knowledge_point` |
| Chinese | `chinese_error` | Error analysis | `problem_case` |

## What to record

- **Mathematics** · State the domain, case boundary and equality condition.
- **Physics** · Identify the system, reference frame, forces and time interval.
- **Chemistry** · Preserve reagents, quantities, units and experimental conditions.
- **Biology** · Distinguish observations, mechanisms and controls. Preserve axes and legends.
- **English** · Retain the passage or sentence, the choice and the evidence for it.
- **Chinese** · Tie each claim to a specific line, rhetorical role or scoring criterion.

[Examples by subject](examples/README.md) · [Template definitions](../../src/gaokao/workflow.ts)
