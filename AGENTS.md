# AGENTS.md — get-the-app

The `/get` link and the "tell me when it's on Android" list that Ouro's app sites share. [README.md](README.md) says
what it does and how a site uses it.

- Run `npm test` before every push. It needs Node 22.13 or later and holds coverage of `src/` at 100%.
- Nothing here names an app, and nothing here has a dependency. What differs between apps is passed in.
- The words people read (pages, emails, error messages) belong to each site, not to this package.
- Sites install a release tag's tarball (the README's install line), because CI has no SSH key for a `github:` dependency. After a change merges, bump `version` in
  `package.json`, tag that commit `v<version>` and push the tag, then update poopalz (`sites/com`) and spoonjoy-v2.
- The rules for the contact in an invite link are in the README. Keep them: after the `#` only, never stored before
  the person presses the button.
- [Every PR merges within 30 minutes](https://github.com/ourostack/.github/blob/main/agents/prs-merge-within-30-minutes.md):
  open pull requests with `gh ouro-pr`.
