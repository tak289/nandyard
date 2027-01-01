// Short addresses of examples in the application: /app/K7M2-Q9XD becomes /app/#K7M2-Q9XD. GitHub Pages answers
// unknown addresses with the 404 page at the root, which loads this script.
const match = location.pathname.match(/^\/app\/([2-9A-Za-z]{4})-?([2-9A-Za-z]{4})(\/task|-?[2-9A-Za-z]{4})?\/?$/);
if (match) location.replace(location.origin + "/app/" + location.search + "#" + match[1] + match[2] + (match[3] || ""));
