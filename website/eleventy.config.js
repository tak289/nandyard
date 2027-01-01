/** Builds the static website: every page in src/ becomes an HTML file in _site/. */
export default function (config) {
  config.addPassthroughCopy("src/assets");
  return { dir: { input: "src", output: "_site" }, markdownTemplateEngine: "njk", htmlTemplateEngine: "njk" };
}
