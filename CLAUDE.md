If a change is noticeable to users, add a changelog entry without prompts:

```sh
changie new --interactive=false --custom '"Labels=iOS, Android, web"' --body 'What changed for users.'
```

List only the platforms that changed, in that order, then `security` for a security
fix. See "Adding a changelog entry" in [CONTRIBUTING.md](CONTRIBUTING.md).
