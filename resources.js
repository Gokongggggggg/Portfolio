const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

const GITHUB_OWNER = "Gokongggggggg";
const GITHUB_REPO = "Portfolio";
const GITHUB_BRANCH = "main";
const GITHUB_FILE_PATH = "resources.md";
const TOKEN_STORAGE_KEY = "gokong_resources_gh_token";

const TIME_FILTERS = [
  { id: "all", label: "All time" },
  { id: "today", label: "Today" },
  { id: "week", label: "This week" },
  { id: "month", label: "This month" }
];

let activeTopicFilter = "all";
let activeTimeFilter = "all";
let shortcutWired = false;
let resourceEntries = [];
let isAddingRow = false;
let isAuthPanelOpen = false;
let isSaving = false;
let statusMessage = null; // { kind: "ok" | "error", text: string }

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function parseLocalDate(value) {
  const match = String(value || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatLocalIsoDate(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function matchesTimeRange(dateValue, range, now = new Date()) {
  if (range === "all") return true;
  const entryDate = parseLocalDate(dateValue);
  if (!entryDate) return false;

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (range === "today") {
    return entryDate.getFullYear() === startOfToday.getFullYear()
      && entryDate.getMonth() === startOfToday.getMonth()
      && entryDate.getDate() === startOfToday.getDate();
  }
  if (range === "week") {
    const dayOffset = (startOfToday.getDay() + 6) % 7; // Monday = 0
    const weekStart = new Date(startOfToday);
    weekStart.setDate(startOfToday.getDate() - dayOffset);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 7);
    return entryDate >= weekStart && entryDate < weekEnd;
  }
  if (range === "month") {
    return entryDate.getFullYear() === startOfToday.getFullYear()
      && entryDate.getMonth() === startOfToday.getMonth();
  }
  return true;
}

function formatResourceDate(value) {
  const parsed = parseLocalDate(value);
  if (!parsed) return value || "-";
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric"
  }).format(parsed).replace(",", "");
}

function extractDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function sanitizeUrl(url) {
  const trimmed = String(url || "").trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : "";
}

function getStoredToken() {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

function setStoredToken(token) {
  try {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } catch {}
}

function clearStoredToken() {
  try {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {}
}

function toBase64Utf8(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function fromBase64Utf8(base64) {
  const binary = atob(String(base64 || "").replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function parseResourcesMarkdown(markdown) {
  const clean = String(markdown || "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\r\n?/g, "\n");
  const rows = [];

  for (const rawLine of clean.split("\n")) {
    const line = rawLine.trim();
    if (!line || !line.includes("|")) continue;

    const stripped = line.replace(/^\|/, "").replace(/\|$/, "");
    const cells = stripped.split("|").map((cell) => cell.trim());
    if (cells.length < 3) continue;

    if (/^[-:\s]+$/.test(cells[0]) && /^[-:\s]+$/.test(cells[1])) continue;
    if (cells[0].toLowerCase() === "date" && (cells[1].toLowerCase() === "topic" || cells[1].toLowerCase() === "tag")) continue;

    const [date = "", topic = "General", title = "", rawUrl = "", notes = ""] = cells;
    if (!title && !rawUrl) continue;

    rows.push({
      date: date || formatLocalIsoDate(),
      topic: topic || "General",
      title: title || rawUrl,
      url: sanitizeUrl(rawUrl),
      notes
    });
  }

  rows.sort((a, b) => new Date(b.date) - new Date(a.date));
  return rows;
}

function buildMarkdownRow(entry) {
  const cleanCell = (val) => String(val || "").replaceAll("|", "\\|").replace(/\s+/g, " ").trim();
  return `| ${cleanCell(entry.date)} | ${cleanCell(entry.topic)} | ${cleanCell(entry.title)} | ${cleanCell(entry.url)} | ${cleanCell(entry.notes)} |`;
}

function serializeResourcesMarkdown(entries) {
  const header = [
    "<!--",
    "  Resources table (managed via resources.html owner mode or edited directly).",
    "  Format: | YYYY-MM-DD | Tag | Title | URL | Notes |",
    "-->",
    "",
    "| Date | Tag | Title | URL | Notes |",
    "| --- | --- | --- | --- | --- |"
  ];
  const sorted = [...entries].sort((a, b) => new Date(b.date) - new Date(a.date));
  return [...header, ...sorted.map(buildMarkdownRow), ""].join("\n");
}

async function githubRequest(path, token, options = {}) {
  const response = await fetch(`https://api.github.com${path}`, {
    ...options,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {})
    }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.message || `GitHub API error (${response.status})`);
  }
  return payload;
}

async function verifyOwnerToken(token) {
  const repo = await githubRequest(`/repos/${GITHUB_OWNER}/${GITHUB_REPO}`, token);
  if (!repo?.permissions?.push) {
    throw new Error("Token does not have write/push permission on this repository.");
  }
  return repo;
}

async function fetchRepoResources(token) {
  const file = await githubRequest(
    `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/${GITHUB_FILE_PATH}?ref=${GITHUB_BRANCH}&t=${Date.now()}`,
    token
  );
  const markdown = fromBase64Utf8(file.content);
  return {
    sha: file.sha,
    entries: parseResourcesMarkdown(markdown)
  };
}

async function commitRepoResources(token, entries, message) {
  let sha = "";
  try {
    const current = await githubRequest(
      `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/${GITHUB_FILE_PATH}?ref=${GITHUB_BRANCH}&t=${Date.now()}`,
      token
    );
    sha = current.sha;
  } catch {}

  const content = serializeResourcesMarkdown(entries);
  await githubRequest(`/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/${GITHUB_FILE_PATH}`, token, {
    method: "PUT",
    body: JSON.stringify({
      message,
      content: toBase64Utf8(content),
      branch: GITHUB_BRANCH,
      ...(sha ? { sha } : {})
    })
  });
}

function renderResourcesUI(root) {
  const isOwner = Boolean(getStoredToken());
  const topics = [...new Set(resourceEntries.map((entry) => entry.topic).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
  const today = formatLocalIsoDate();

  const dropdownHtml = (name, label, items, filterAttr) => `
    <div class="catalog-dropdown">
      <button type="button" class="catalog-dropdown-toggle" data-dropdown-toggle="${name}" aria-expanded="false" aria-haspopup="true">
        <span>${escapeHtml(label)}</span>
        <strong data-dropdown-value="${name}">All</strong>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
      </button>
      <div class="catalog-dropdown-panel" data-dropdown-panel="${name}" hidden>
        ${items.map((item) => `
          <button type="button" data-${filterAttr}="${escapeHtml(item.id)}">
            <span>${escapeHtml(item.label)}</span>
            <small>0</small>
          </button>
        `).join("")}
      </div>
    </div>
  `;

  root.innerHTML = `
    <div class="resources-toolbar-row">
      <div class="resources-filters">
        ${dropdownHtml("time", "Time", TIME_FILTERS, "time-filter")}
        ${dropdownHtml("topic", "Tag", [{ id: "all", label: "All" }, ...topics.map((t) => ({ id: t, label: t }))], "topic-filter")}
      </div>
      ${isOwner
        ? `<div class="resources-owner-actions">
             <button type="button" class="resource-new-row-btn${isAddingRow ? " is-active" : ""}" data-add-row-toggle>
               ${isAddingRow ? "Cancel" : "+ New Row"}
             </button>
             <button type="button" class="resource-lock-btn is-unlocked" data-owner-logout title="Lock owner mode">
               <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>
               <span>Lock</span>
             </button>
           </div>`
        : ""}
    </div>

    ${!isOwner && isAuthPanelOpen ? `
      <form class="resource-auth-panel" data-auth-form>
        <div class="resource-auth-head">
          <span>Owner Unlock</span>
          <small>
            Paste a GitHub Fine-grained Token scoped only to
            <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer noopener"><code>${escapeHtml(GITHUB_REPO)}</code> (Contents: Read & Write)</a>.
            Saved only in your browser.
          </small>
        </div>
        <div class="resource-auth-row">
          <input type="password" name="token" placeholder="github_pat_..." autocomplete="off" required>
          <button type="submit" class="button primary">Unlock</button>
        </div>
      </form>
    ` : ""}

    ${statusMessage ? `
      <p class="resource-status-banner is-${escapeHtml(statusMessage.kind)}" role="status">
        ${escapeHtml(statusMessage.text)}
      </p>
    ` : ""}

    <p class="catalog-result-count" aria-live="polite"></p>
    <div class="resources-table-wrap">
      <table class="resources-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Tag</th>
            <th>Source</th>
            <th>Notes</th>
            ${isOwner ? '<th class="resource-col-actions"></th>' : ""}
          </tr>
        </thead>
        <tbody data-resource-rows></tbody>
      </table>
    </div>
    <datalist id="resource-topic-list">
      ${topics.map((t) => `<option value="${escapeHtml(t)}"></option>`).join("")}
    </datalist>
  `;

  const tbody = root.querySelector("[data-resource-rows]");
  const countNode = root.querySelector(".catalog-result-count");

  const inlineRowHtml = () => `
    <tr class="resource-inline-row" data-inline-row>
      <td class="resource-col-date">
        <input class="resource-cell-input" type="date" name="date" value="${escapeHtml(today)}" aria-label="Date" required>
      </td>
      <td class="resource-col-topic">
        <input class="resource-cell-input" type="text" name="topic" list="resource-topic-list" placeholder="Web / XSS" aria-label="Tag" required>
      </td>
      <td class="resource-col-title">
        <div class="resource-cell-stack">
          <input class="resource-cell-input" type="text" name="title" placeholder="Source title" aria-label="Title" required>
          <input class="resource-cell-input is-url" type="url" name="url" placeholder="https://..." aria-label="URL" required>
        </div>
      </td>
      <td class="resource-col-notes">
        <input class="resource-cell-input" type="text" name="notes" placeholder="Your note on this source" aria-label="Notes">
      </td>
      <td class="resource-col-actions">
        <div class="resource-inline-actions">
          <button type="button" class="resource-save-btn" data-save-row ${isSaving ? "disabled" : ""}>${isSaving ? "..." : "Save"}</button>
          <button type="button" class="resource-cancel-btn" data-cancel-row ${isSaving ? "disabled" : ""}>×</button>
        </div>
      </td>
    </tr>
  `;

  const renderRow = (entry, index) => {
    const domain = entry.url ? extractDomain(entry.url) : "";
    const resourceCell = entry.url
      ? `<a class="resource-link" href="${escapeHtml(entry.url)}" target="_blank" rel="noreferrer noopener">
           <span>${escapeHtml(entry.title)}</span>
           <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8"/></svg>
         </a>${domain ? `<small class="resource-domain">${escapeHtml(domain)}</small>` : ""}`
      : `<span class="resource-plain-title">${escapeHtml(entry.title)}</span>`;

    return `
      <tr>
        <td class="resource-col-date"><time datetime="${escapeHtml(entry.date)}">${escapeHtml(formatResourceDate(entry.date))}</time></td>
        <td class="resource-col-topic"><button type="button" class="resource-topic-pill${activeTopicFilter === entry.topic ? " is-active" : ""}" data-pill-filter="${escapeHtml(entry.topic)}">${escapeHtml(entry.topic)}</button></td>
        <td class="resource-col-title">${resourceCell}</td>
        <td class="resource-col-notes">${entry.notes ? escapeHtml(entry.notes) : '<span class="resource-muted">-</span>'}</td>
        ${isOwner ? `<td class="resource-col-actions"><button type="button" class="resource-delete-btn" data-delete-index="${index}" title="Delete row" aria-label="Delete ${escapeHtml(entry.title)}">×</button></td>` : ""}
      </tr>
    `;
  };

  const wireInlineRow = () => {
    const row = tbody.querySelector("[data-inline-row]");
    if (!row) return;

    const submitInlineRow = async () => {
      const date = row.querySelector('input[name="date"]').value.trim() || today;
      const topic = row.querySelector('input[name="topic"]').value.trim();
      const title = row.querySelector('input[name="title"]').value.trim();
      const urlRaw = row.querySelector('input[name="url"]').value.trim();
      const notes = row.querySelector('input[name="notes"]').value.trim();
      const url = sanitizeUrl(urlRaw);

      if (!topic || !title || !url) {
        statusMessage = { kind: "error", text: "Please fill Tag, Title, and a valid https:// URL." };
        renderResourcesUI(root);
        return;
      }

      const token = getStoredToken();
      if (!token) return;

      isSaving = true;
      statusMessage = null;
      const saveBtn = row.querySelector("[data-save-row]");
      if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.textContent = "Saving...";
      }

      try {
        const latest = await fetchRepoResources(token).catch(() => ({ entries: resourceEntries }));
        const nextEntries = [{ date, topic, title, url, notes }, ...latest.entries]
          .sort((a, b) => new Date(b.date) - new Date(a.date));

        await commitRepoResources(token, nextEntries, `add resource: ${title}`);
        resourceEntries = nextEntries;
        isAddingRow = false;
        isSaving = false;
        statusMessage = { kind: "ok", text: `Added "${title}" and pushed to GitHub! Live site updates in ~30s.` };
        renderResourcesUI(root);
      } catch (err) {
        isSaving = false;
        statusMessage = { kind: "error", text: `Save failed: ${err.message}` };
        renderResourcesUI(root);
      }
    };

    row.querySelector("[data-save-row]").addEventListener("click", submitInlineRow);
    row.querySelector("[data-cancel-row]").addEventListener("click", () => {
      isAddingRow = false;
      statusMessage = null;
      renderResourcesUI(root);
    });
    row.querySelectorAll("input").forEach((input) => {
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          submitInlineRow();
        } else if (event.key === "Escape") {
          isAddingRow = false;
          renderResourcesUI(root);
        }
      });
    });

    const topicInput = row.querySelector('input[name="topic"]');
    if (topicInput) topicInput.focus();
  };

  const refreshTable = () => {
    const now = new Date();

    root.querySelectorAll("[data-time-filter]").forEach((button) => {
      const range = button.dataset.timeFilter || "all";
      const count = resourceEntries.filter((entry) =>
        matchesTimeRange(entry.date, range, now) &&
        (activeTopicFilter === "all" || entry.topic === activeTopicFilter)
      ).length;
      button.querySelector("small").textContent = count;
      button.classList.toggle("is-active", range === activeTimeFilter);
      button.classList.toggle("is-zero", count === 0);
    });

    root.querySelectorAll("[data-topic-filter]").forEach((button) => {
      const topic = button.dataset.topicFilter || "all";
      const count = resourceEntries.filter((entry) =>
        matchesTimeRange(entry.date, activeTimeFilter, now) &&
        (topic === "all" || entry.topic === topic)
      ).length;
      button.querySelector("small").textContent = count;
      button.classList.toggle("is-active", topic === activeTopicFilter);
      button.classList.toggle("is-zero", count === 0);
    });

    const filtered = resourceEntries.filter((entry) =>
      matchesTimeRange(entry.date, activeTimeFilter, now) &&
      (activeTopicFilter === "all" || entry.topic === activeTopicFilter)
    );

    countNode.textContent = filtered.length === resourceEntries.length
      ? `${resourceEntries.length} ${resourceEntries.length === 1 ? "entry" : "entries"}`
      : `Showing ${filtered.length} of ${resourceEntries.length} entries`;

    const rowsHtml = filtered.length
      ? filtered.map((entry) => renderRow(entry, resourceEntries.indexOf(entry))).join("")
      : (isAddingRow ? "" : `<tr><td colspan="${isOwner ? 5 : 4}" class="resources-empty">No entries match this filter.</td></tr>`);

    tbody.innerHTML = (isOwner && isAddingRow ? inlineRowHtml() : "") + rowsHtml;

    if (isOwner && isAddingRow) wireInlineRow();

    tbody.querySelectorAll("[data-pill-filter]").forEach((pill) => {
      pill.addEventListener("click", () => {
        const tag = pill.dataset.pillFilter || "all";
        activeTopicFilter = activeTopicFilter === tag ? "all" : tag;
        refreshTable();
      });
    });

    if (isOwner) {
      tbody.querySelectorAll("[data-delete-index]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const idx = Number(btn.dataset.deleteIndex);
          const target = resourceEntries[idx];
          if (!target) return;
          if (!window.confirm(`Delete "${target.title}"?`)) return;

          const token = getStoredToken();
          if (!token) return;
          try {
            const nextEntries = resourceEntries.filter((_, i) => i !== idx);
            await commitRepoResources(token, nextEntries, `remove resource: ${target.title}`);
            resourceEntries = nextEntries;
            statusMessage = { kind: "ok", text: `Deleted "${target.title}" from GitHub.` };
            renderResourcesUI(root);
          } catch (err) {
            statusMessage = { kind: "error", text: `Delete failed: ${err.message}` };
            renderResourcesUI(root);
          }
        });
      });
    }
    const activeTimeLabel = (TIME_FILTERS.find((item) => item.id === activeTimeFilter) || TIME_FILTERS[0]).label;
    root.querySelector('[data-dropdown-value="time"]').textContent = activeTimeLabel;
    root.querySelector('[data-dropdown-value="topic"]').textContent = activeTopicFilter === "all" ? "All" : activeTopicFilter;
    root.querySelector('[data-dropdown-toggle="time"]').classList.toggle("has-filter", activeTimeFilter !== "all");
    root.querySelector('[data-dropdown-toggle="topic"]').classList.toggle("has-filter", activeTopicFilter !== "all");
  };

  const closeDropdowns = () => {
    root.querySelectorAll(".catalog-dropdown").forEach((wrapper) => {
      wrapper.querySelector(".catalog-dropdown-toggle").setAttribute("aria-expanded", "false");
      wrapper.querySelector(".catalog-dropdown-panel").hidden = true;
    });
  };

  root.querySelectorAll(".catalog-dropdown-toggle").forEach((toggle) => {
    toggle.addEventListener("click", () => {
      const panel = toggle.closest(".catalog-dropdown").querySelector(".catalog-dropdown-panel");
      const willOpen = panel.hidden;
      closeDropdowns();
      panel.hidden = !willOpen;
      toggle.setAttribute("aria-expanded", String(willOpen));
    });
  });

  root.querySelectorAll("[data-time-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      activeTimeFilter = button.dataset.timeFilter || "all";
      refreshTable();
      closeDropdowns();
    });
  });

  root.querySelectorAll("[data-topic-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      activeTopicFilter = button.dataset.topicFilter || "all";
      refreshTable();
      closeDropdowns();
    });
  });

  const authForm = root.querySelector("[data-auth-form]");
  if (authForm) {
    const tokenInput = authForm.querySelector('input[name="token"]');
    if (tokenInput) tokenInput.focus();
    authForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const input = authForm.querySelector('input[name="token"]');
      const btn = authForm.querySelector('button[type="submit"]');
      const token = (input?.value || "").trim();
      if (!token) return;

      btn.disabled = true;
      btn.textContent = "Checking...";
      statusMessage = null;
      try {
        await verifyOwnerToken(token);
        setStoredToken(token);
        const latest = await fetchRepoResources(token).catch(() => null);
        if (latest?.entries) {
          resourceEntries = latest.entries;
        }
        isAuthPanelOpen = false;
        isAddingRow = true;
        statusMessage = { kind: "ok", text: "Owner mode unlocked." };
        renderResourcesUI(root);
      } catch (err) {
        statusMessage = { kind: "error", text: err.message };
        renderResourcesUI(root);
      }
    });
  }

  const addRowToggle = root.querySelector("[data-add-row-toggle]");
  if (addRowToggle) {
    addRowToggle.addEventListener("click", () => {
      isAddingRow = !isAddingRow;
      statusMessage = null;
      renderResourcesUI(root);
    });
  }

  const logoutBtn = root.querySelector("[data-owner-logout]");
  if (logoutBtn) {
    logoutBtn.addEventListener("click", () => {
      clearStoredToken();
      isAddingRow = false;
      isAuthPanelOpen = false;
      statusMessage = null;
      renderResourcesUI(root);
    });
  }

  if (!shortcutWired) {
    shortcutWired = true;
    const closeAllDropdowns = () => {
      document.querySelectorAll(".catalog-dropdown-panel").forEach((panel) => {
        panel.hidden = true;
      });
      document.querySelectorAll(".catalog-dropdown-toggle").forEach((toggle) => {
        toggle.setAttribute("aria-expanded", "false");
      });
    };
    document.addEventListener("click", (event) => {
      if (event.target instanceof Element && event.target.closest(".catalog-dropdown")) return;
      closeAllDropdowns();
    });
    document.addEventListener("keydown", (event) => {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "e" && !getStoredToken()) {
        event.preventDefault();
        isAuthPanelOpen = !isAuthPanelOpen;
        statusMessage = null;
        renderResourcesUI(root);
        return;
      }
      if (event.key === "Escape") closeAllDropdowns();
    });
  }

  refreshTable();
}

function initRevealMotion() {
  const targets = document.querySelectorAll(".reveal-target");
  if (!targets.length) return;
  if (reducedMotionQuery.matches || !("IntersectionObserver" in window)) {
    targets.forEach((target) => target.classList.add("is-visible"));
    return;
  }
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add("is-visible");
      observer.unobserve(entry.target);
    });
  }, { threshold: 0.08 });
  targets.forEach((target) => observer.observe(target));
}

async function initResourcesPage() {
  const root = document.querySelector("#resources-root");
  if (!root) return;

  const params = new URLSearchParams(window.location.search);
  if ((params.has("owner") || params.has("edit") || window.location.hash === "#owner") && !getStoredToken()) {
    isAuthPanelOpen = true;
  }

  initRevealMotion();
  const token = getStoredToken();
  try {
    if (token) {
      const latest = await fetchRepoResources(token).catch(() => null);
      if (latest?.entries) {
        resourceEntries = latest.entries;
        renderResourcesUI(root);
        return;
      }
    }
    const response = await fetch("resources.md", { cache: "no-store" });
    if (!response.ok) throw new Error("Unable to load resources.md");
    const markdown = await response.text();
    resourceEntries = parseResourcesMarkdown(markdown);
    renderResourcesUI(root);
  } catch (error) {
    root.innerHTML = `<p class="catalog-empty">Unable to load resources.</p>`;
  }
}

initResourcesPage();
