# Data of the project page

The files in this folder are what the [project page](https://multiverse-benchmark.com) reads: the task explorer, the tool explorer, the result explorer, and the worked example. They are exported in a form made for the page.

**To use the MultiVerse data, use the dataset on the Hugging Face Hub: [google/MultiVerse](https://huggingface.co/datasets/google/MultiVerse).** It holds the tasks of each release (the revisions `v1.0.0` and `v1.1.0`) in the form the [evaluation code](https://github.com/google-deepmind/MultiVerse) reads.

| Folder | What it holds |
| --- | --- |
| `v1.0.0/`, `v1.1.0/` | The validation tasks of the release, the saved states of each task, the task list (`tasks.json`), and the record of the export (`manifest.json`). `v1.1.0/runs/` holds the runs of the leaderboard models. |
| `v1.0.0/tool-source/`, `v1.1.0/tool-source/` | A copy of the release's API code from the evaluation code repository. |
| `demos/figure1-message-demo/` | The worked example of the main page. It is not one of the validation tasks. |

Each task, state, and run file carries the contamination canary of its task (`contaminationCanary`). MultiVerse evaluation data should be excluded from training corpora.

## License

The data in this folder is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), as is the dataset; the license text is `LICENSE`. The API code under `<release>/tool-source/` is licensed under Apache 2.0 (`<release>/tool-source/LICENSE`).
