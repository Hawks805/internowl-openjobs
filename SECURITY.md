# Security policy

## Supported versions

Security fixes are released for the latest minor version.

| Version | Supported |
| ------- | --------- |
| 0.1.x   | Yes       |

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub's
[private vulnerability reporting](https://github.com/Hawks805/internowl-openjobs/security/advisories/new)
for this repository. Do not open a public issue for a security problem.

Include what you can of:

- the version affected;
- an input or sequence of calls that shows the problem;
- what you expected to happen and what happened instead.

You should get an acknowledgement within seven days. If the report is
confirmed, a fix and an advisory will be published together, and you will be
credited unless you ask not to be.

## What counts

This library parses untrusted data, so these are in scope:

- an input that makes a parser hang or use unbounded time or memory (for
  example, catastrophic regular-expression backtracking);
- an input that causes prototype pollution or code execution;
- an HTML tag in the source surviving `cleanHtml` as a tag in the plain-text
  description (text the source wrote in escaped form, such as `&lt;b&gt;`,
  decoding to the characters `<b>` is expected; see below);
- a formula surviving CSV export with `sanitizeFormulas` enabled;
- `fetchBoard` or `buildBoardUrl` being steered to a host other than the
  documented vendor endpoints, including by a redirect.

Out of scope: incorrect classification or parsing of a listing (please open a
normal issue), and problems in applications that use this library unsafely,
such as rendering `descriptionHtml` without sanitizing it or inserting a
plain-text field into a page without escaping it.

## A note on `descriptionHtml` and the text fields

`descriptionHtml` is the source's HTML, passed through unchanged. It is not
sanitized. Sanitize it with a dedicated HTML sanitizer before inserting it
into a page.

`title`, `company` and `descriptionText` are plain text, not safe HTML. Tags
are removed, but text the source wrote in escaped form, such as `&lt;b&gt;`,
is decoded to the characters `<b>`. HTML-escape these fields on output like
any other text.
