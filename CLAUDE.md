If a change is noticeable to users, add a changelog entry without prompts:

```sh
changie new --interactive=false --custom '"Platforms=iOS, Android, web"' --body 'What changed for users.'
```

List only the platforms that changed, in that order. See "Adding a changelog
entry" in [CONTRIBUTING.md](CONTRIBUTING.md).

A web app sees the same behavior on iOS and Android. A change to one covers the
other in the same pull request, with tests on both, even if the difference is
old. The native APIs follow the conventions of their own platform and do not
have to match. If the system forces a difference that the web app notices, the
pull request says why.
