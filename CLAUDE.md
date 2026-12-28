If a change is noticeable to users, add a changelog entry without prompts:

```sh
changie new --interactive=false --custom '"Platforms=iOS, Android, web"' --body 'What changed for users.'
```

List only the platforms that changed, in that order. See "Adding a changelog
entry" in [CONTRIBUTING.md](CONTRIBUTING.md).

Behavior is the same on iOS and Android. A change to one covers the other in the
same pull request, with tests on both, even if the difference is old. Only what
the system forces or the idiom of the language may differ, and the pull request
says why.
