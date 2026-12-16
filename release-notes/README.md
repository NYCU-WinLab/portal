# Release notes

One file per pull request that changes something members see: `<branch>.md`, in Chinese, one change per line, written for members (what they can do now), not for developers. Internal changes (refactors, CI, dependencies) get no file.

The deploy publishes each new file once (`scripts/migrate.ts`), stamped with the deployed commit. Members read them on `/changelog`. The update dialog is off until releases replace per-deploy notes (issue 661). Never rename or edit a published file: the slug is its id.

