If a change is noticeable to users, add a changelog entry without prompts:

```sh
changie new --interactive=false --custom '"Platforms=iOS, Android, web"' --body 'What changed for users.'
```

List only the platforms that changed, in that order. See "Adding a changelog
entry" in [CONTRIBUTING.md](CONTRIBUTING.md).
