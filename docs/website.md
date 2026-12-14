# Clockstitch website

The landing page in [site](../site/) is plain HTML, CSS, SVG and local assets. Open [index.html](../site/index.html) to preview it. No build, API call, analytics or third-party font service is required.

## Publish on GitHub Pages

The [Pages settings](https://github.com/clockstitch/clockstitch/settings/pages) use **GitHub Actions** as the source and **clockstitch.com** as the custom domain. The [website workflow](../.github/workflows/pages.yml) checks relevant pull requests and saves light and dark desktop and phone screenshots in the `website-previews` artifact. A push to main that changes the website runs the checks and publishes only `site/` through the `github-pages` environment. You can also run **Clockstitch website** manually from main. Desktop release approval and signing stay separate.

### Domain and HTTPS

1. Keep the custom domain in GitHub Pages settings. GitHub [ignores a CNAME file for Actions deployments](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site). To protect the domain, [verify it for the Clockstitch organization](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/verifying-your-custom-domain-for-github-pages) and keep the supplied TXT record.
2. Set one A record at `@` for each of `185.199.108.153`, `185.199.109.153`, `185.199.110.153` and `185.199.111.153`. Set the `www` CNAME to `clockstitch.github.io`. Remove conflicting parking records. Preserve email and verification records.
3. Wait for GitHub to validate DNS and issue a certificate, then enable **Enforce HTTPS**. Confirm HTTP and www redirect to [https://clockstitch.com/](https://clockstitch.com/). Check the nested 404 recovery link, installer redirects, [robots.txt](https://clockstitch.com/robots.txt) and [sitemap](https://clockstitch.com/sitemap.xml). Submit the sitemap in Search Console.
4. If the canonical domain changes, update the metadata and structured data in `index.html`, the sitemap, robots file and test URL. The error page assumes hosting at the domain root.

### Strict Transport Security

GitHub Pages serves the HTTPS response. To enable HSTS, [request it from GitHub Support](https://github.com/orgs/community/discussions/113716#discussioncomment-12344699) for `clockstitch.com` on `clockstitch/clockstitch`. Ask for `Strict-Transport-Security: max-age=86400` or longer on the apex domain. Check the HTTPS response headers after activation. **Enforce HTTPS** redirects HTTP requests separately.

### Content Security Policy

The homepage permits only its existing inline script by SHA-256. After editing that script, review the change and update its hash in the CSP meta tag using the following command from the repository root. Include the whitespace between the script tags. The site tests exercise the download controls with the policy enabled.

```sh
node -e "const html = require('node:fs').readFileSync('site/index.html', 'utf8'); console.log(require('node:crypto').createHash('sha256').update(html.split('<script>')[1].split('</script>')[0]).digest('base64'))"
```

## Releases

The installer and checksum links use [GitHub’s latest-release URLs](https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases). No site deployment is needed for a new version with the same filenames. Keep the links, structured data and tests aligned with [the publisher](../scripts/publish-update.mjs). Update installation warnings and OS requirements when they change.

On Mac and Windows the hero and download section link to the same installer. The matching requirements, test-build warning and checksum accompany the single download button. Other desktop systems use a manual Mac or Windows choice. The full release is linked for anyone downloading for a different computer.

Phones and tablets get a note to open the site on a computer. The navigation download link, installer section, picker and release links are removed on recognized mobile devices. The controls start hidden, so blocked or disabled scripting also leaves them unavailable on desktop. Screen width never determines download eligibility. Browser platform signals can be spoofed, and this page cannot restrict direct access to GitHub’s public assets.

## Check locally

Use the repository’s Node version and run the following commands at the repository root.

```sh
npm ci --ignore-scripts
npx playwright install chromium --only-shell
node tests/site.mjs
```

The test serves local files to Playwright under the expected project URL. It checks download selection, metadata, accessible interactions, responsive widths and the page size without downloading installers. See the [WCAG 2.2 A and AA review](website-accessibility.md) for the criteria, results, manual checks and remaining assistive technology verification.

## Assets

- The mark and social card use the Clockstitch artwork in [assets](../assets/). The page follows the system color scheme. Both the dial and the linked timeline change with it, including when JavaScript is disabled. The dial illustrates 30 minutes of research within 45 minutes of design work.
- The two timeline images come from the [light visual test](../tests/baselines/timeline.png) and the [dark screenshot gallery](../screenshots/day.png). Refresh them with `cwebp -lossless -m 6 tests/baselines/timeline.png -o site/assets/day.webp` and `cwebp -lossless -m 6 screenshots/day.png -o site/assets/day-dark.webp`. Keep their dimensions and the example in the tour consistent with the images.
- DM Sans and Instrument Serif are self-hosted WOFF2 subsets from Fontsource with their SIL Open Font Licenses in `site/assets/`. The italic font includes just the characters used in “one click away.” Regenerate it with FontTools `pyftsubset` when changing that line, or replace it with the Latin italic WOFF2.
