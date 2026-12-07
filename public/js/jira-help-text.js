// @ts-check
// Trusted static HTML for the "How to export from Jira" modal.

/** @param {string} jql @param {string} label */
const query = (jql, label) => `
  <div class="jira-help__query"><p class="jira-help__label">${label}</p>
  <pre><code data-jql>${jql.replaceAll('"', "&quot;")}</code><button type="button" class="btn btn-ghost" data-copy-jql>Copy</button></pre></div>`;

/** @param {string} src @param {string} alt @param {string} caption */
const figure = (src, alt, caption) =>
  `<figure><img src="${src}" alt="${alt}" loading="lazy" /><figcaption>${caption}</figcaption></figure>`;

export const JIRA_HELP_HTML = `<ol class="jira-help">
  <li><h3>Mark the candidates</h3>
    <p>Add a label (for example <strong>PI-4</strong>) to each candidate ticket <strong>and its epic</strong>, or note the ticket keys.</p></li>
  <li><h3>Search with JQL</h3>
    <p>Go to Filters, then Advanced issue search, and switch to JQL. Paste one of these:</p>
    ${query('labels = "PI-4" ORDER BY Rank ASC', "By label")}
    ${query("key in (NOVA-101, NOVA-106, NOVA-107) ORDER BY Rank ASC", "By key")}
    ${query('labels = "PI-4" OR key in (NOVA-101, NOVA-102) ORDER BY Rank ASC', "By label, plus epics that are not labelled")}
    ${figure("/illos/jira-search.svg", "Mock-up of a Jira search page with the JQL toggle on, the query labels = PI-4 ORDER BY Rank ASC in the search box, and three matching tickets listed below.", "The JQL search box.")}</li>
  <li><h3>Optional: save the filter</h3>
    <p>Next planning interval you then only change the label.</p></li>
  <li><h3>Export</h3>
    <p>Choose Export, then <strong>Export CSV (all fields)</strong>.</p>
    ${figure("/illos/jira-export.svg", "Mock-up of the Export menu dropped down from the Export button, with Export CSV (all fields) highlighted.", "The Export menu.")}</li>
  <li><h3>Back in Sprintplan</h3>
    <p>Choose the file in the picker. Include the epics, or their stories land in &ldquo;No epic&rdquo;.</p>
    ${figure("/illos/plan-picker.svg", "Mock-up of the Sprintplan file picker with a CSV file chosen and the summary line Jira: 5 epics, 38 stories, 3 dependencies.", "The summary line confirms what was read.")}</li>
</ol>`;
