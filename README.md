# Nandyard

Digital logic in the browser. This repository is being set up; the source code will follow.

## Website

`website/` holds the site at <https://nandyard.dev>, built with [Eleventy](https://www.11ty.dev/). Every Markdown
file in `website/src/` becomes a page: `website/src/about.md` is served as `/about/`.

    cd website
    npm ci
    npm run dev      # preview at http://localhost:8080/
    npm run build    # static files in website/_site/

Every push to `main` publishes the site on GitHub Pages.
