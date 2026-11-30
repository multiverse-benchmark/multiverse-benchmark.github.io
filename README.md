<p align="center">
  <img src="docs/assets/multiverse-banner.svg" alt="MultiVerse" width="100%">
</p>

<h3 align="center">MultiVerse: A Trustworthy Tool-Use Benchmark for Real-World Task Delegation under Harnesses</h3>

<p align="center">
  <b>Sohee Yang</b><sup>1,3,*,†</sup>,
  <b>Selcuk Gun</b><sup>2,*</sup>,
  <b>Nora Kassner</b><sup>1,*</sup>,
  <b>Rafael Mosquera-Gómez</b><sup>5,*</sup>,<br>
  Minsuk Chang<sup>1</sup>,
  Yennie Jun<sup>1</sup>,
  Yuan Shangguan<sup>1</sup>,
  Julie Liu<sup>1</sup>,
  Idan Heimlich Shtacher<sup>1</sup>,
  Michele Bevilacqua<sup>1</sup>,
  Yang Song<sup>1</sup>,
  Abhijit Rao<sup>1</sup>,
  Sun Jae Lee<sup>1</sup>,
  Eric Zhu<sup>1</sup>,
  Chenmei Li<sup>1</sup>,
  Palak Jain<sup>1</sup>,
  Abhirut Gupta<sup>1</sup>,
  Jifan Zhu<sup>1</sup>,
  Shashi Narayan<sup>1</sup>,
  Stephan Lee<sup>1</sup>,
  Prateek Kolhar<sup>1</sup>,
  Anirudha Rayasam<sup>2</sup>,
  Xiaowei Li<sup>2</sup>,
  Kurt Bollacker<sup>5</sup>,
  Peter Mattson<sup>5,2</sup>,<br>
  <b>Mor Geva</b><sup>4,*</sup>,
  <b>Max Bartolo</b><sup>1,*</sup>,
  <b>Sebastian Riedel</b><sup>1,*</sup>
</p>

<p align="center">
  <sup>1</sup><b>Google DeepMind</b> &nbsp;&nbsp; <sup>2</sup>Google &nbsp;&nbsp; <sup>3</sup>UCL &nbsp;&nbsp; <sup>4</sup>Tel Aviv University &nbsp;&nbsp; <sup>5</sup>MLCommons
</p>

<p align="center">
  <sup>*</sup>Core contributor &nbsp;&nbsp; <sup>†</sup>Project lead
</p>

<p align="center">
  🪐 <a href="https://multiverse-benchmark.com">Project page</a>
  &nbsp;·&nbsp;
  📄 <a href="https://arxiv.org/abs/2611.37957">Paper</a>
  &nbsp;·&nbsp;
  🛠️ <a href="https://github.com/google-deepmind/MultiVerse">Code</a>
  &nbsp;·&nbsp;
  🗄️ <a href="https://huggingface.co/datasets/google/MultiVerse">Dataset</a>
  &nbsp;·&nbsp;
  🧭 <a href="https://multiverse-benchmark.com/deep-dive.html#explorer">Task explorer</a>
  &nbsp;·&nbsp;
  📊 <a href="https://multiverse-benchmark.com/deep-dive.html#leaderboard">Leaderboard</a>
  &nbsp;·&nbsp;
  📝 <a href="#citation">Citation</a>
</p>

MultiVerse is a trustworthy tool-use benchmark from Google DeepMind for
real-world task delegation under harnesses. It simulates 35 real-world
services, including Gmail, Slack, WhatsApp, Instagram, and Spotify, with >800
tools in a self-contained sandbox. There are four task settings: single-turn or
multi-turn (with a user simulator), with or without behavioral steering
instructions.

## This repository

This repository is the source of the MultiVerse project page,
[multiverse-benchmark.com](https://multiverse-benchmark.com): the leaderboard,
the task explorer, the result explorer, the tool explorer, and a read-only
desktop for looking at the simulated services of a task. The page is a static
site, and all of its data is in this repository.

The repository also runs the submission process of the validation set
leaderboard: a submission is a pull request here, a workflow checks it, and
merging it puts the entry on the leaderboard.

## Leaderboard submissions

Submissions to the validation set leaderboard are made with the
`multiverse submit` command of the
[evaluation code](https://github.com/google-deepmind/MultiVerse); its
[submission guide](https://github.com/google-deepmind/MultiVerse/blob/main/docs/leaderboard-submission.md)
has the details. In short:

1. Evaluate the model on the four task settings of the validation set with
   `multiverse eval`.
2. Run `multiverse submit` on the four finished evaluations. It checks them
   and writes two files: a score file and an archive of the trajectories.
3. Run it again with `--publish`. It opens a pull request in this repository
   that adds the two files under `submissions/`, from a fork under your GitHub
   account (it makes the fork if you have none).

`--publish` needs a GitHub account and a token that can fork a public
repository and open a pull request: a personal access token (classic) with the
`public_repo` scope, which gives write access to public repositories. When no token is set up, the command asks for it in the
terminal and saves it for the next time. A token in `GITHUB_TOKEN` or
`GH_TOKEN`, or a [GitHub CLI](https://cli.github.com/) logged in with
`gh auth login`, is used without a question.

The pull request is checked automatically, and the result is posted on it as a
comment. Once a maintainer merges it, the site is rebuilt with the new entry:
the model is on the leaderboard, and its trajectories can be read in the task
explorer like those of the baselines.

**About submitted entries.** The validation set leaderboard accepts
submissions so that results are easy to access and share across the community,
and it relies on the trust and good faith of each submitter. The checks
confirm that an entry's numbers follow from its published trajectories and
verifier votes, but neither the evaluation nor the verification is run again,
so results submitted by anyone other than the maintainers are not guaranteed
to be accurate or free of fabrication. For a controlled comparison, run the
evaluation yourself. If you suspect that a submission is fabricated, comment
on its [pull request](https://github.com/multiverse-benchmark/multiverse-benchmark.github.io/pulls?q=is%3Apr),
tagging @multiverse-benchmark.

[submissions/README.md](submissions/README.md) describes the two files, what
is checked, and what a maintainer does.

## Development

[DEV_GUIDE.md](DEV_GUIDE.md) describes how to run and build the site, how its
data is laid out and regenerated, and how to run the checks.

## Citation

If you use MultiVerse in your work, please cite the paper:

```bibtex
@article{yang2026multiverse,
  title   = {{MultiVerse}: A Trustworthy Tool-Use Benchmark for Real-World Task Delegation under Harnesses},
  author  = {Sohee Yang and Selcuk Gun and Nora Kassner and Rafael Mosquera-G{\'o}mez and Minsuk Chang and Yennie Jun and Yuan Shangguan and Julie Liu and Idan {Heimlich Shtacher} and Michele Bevilacqua and Yang Song and Abhijit Rao and Sun Jae Lee and Eric Zhu and Chenmei Li and Palak Jain and Abhirut Gupta and Jifan Zhu and Shashi Narayan and Stephan Lee and Prateek Kolhar and Anirudha Rayasam and Xiaowei Li and Kurt Bollacker and Peter Mattson and Mor Geva and Max Bartolo and Sebastian Riedel},
  year    = {2026},
  journal = {arXiv preprint arXiv:2611.37957},
  url     = {https://arxiv.org/abs/2611.37957}
}
```

## License

`LICENSE.md` (Apache 2.0) is the license of the code in this repository.

- **Data.** The data under `public/data` (the tasks, saved states, task lists, and runs of each release, and the worked example) is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), as is the [dataset](https://huggingface.co/datasets/google/MultiVerse). The license text is `public/data/LICENSE`.
- **Tool source.** The API code under `public/data/<release>/tool-source/` is a copy of the code repository's files and is licensed under Apache 2.0, like the code repository (`public/data/<release>/tool-source/LICENSE`). Every Python file carries its license header.
- **Desktop.** The desktop in `gui-src` has its own license file (`gui-src/LICENSE.upstream`).

A file that carries its own notice keeps it.
