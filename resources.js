const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

const GITHUB_OWNER = "Gokongggggggg";
const GITHUB_REPO = "Portfolio";
const GITHUB_BRANCH = "main";
const GITHUB_FILE_PATH = "resources.md";
const TOKEN_STORAGE_KEY = "gokong_resources_gh_token";

let shortcutWired = false;
let resourceEntries = [];
let isAddingRow = false;
let editingIndex = null;
let editDraft = null;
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

function computeResourceStreak(entries) {
  const days = [...new Set(entries.map((entry) => entry.date).filter((date) => parseLocalDate(date)))]
    .sort((a, b) => parseLocalDate(b) - parseLocalDate(a));
  if (!days.length) return 0;
  let streak = 1;
  let cursor = parseLocalDate(days[0]);
  for (let i = 1; i < days.length; i++) {
    const expected = new Date(cursor);
    expected.setDate(cursor.getDate() - 1);
    const current = parseLocalDate(days[i]);
    if (current.getTime() !== expected.getTime()) break;
    streak++;
    cursor = current;
  }
  return streak;
}

function renderResourceStats() {
  const setStat = (key, value) => {
    document.querySelectorAll(`[data-resource-stat="${key}"]`).forEach((node) => {
      node.textContent = value;
    });
  };
  const streak = computeResourceStreak(resourceEntries);
  setStat("total", resourceEntries.length);
  setStat("streak", `${streak} ${streak === 1 ? "day" : "days"}`);
  setStat("latest", resourceEntries[0]?.date ? formatResourceDate(resourceEntries[0].date) : "-");
}

function renderResourcesUI(root) {
  const isOwner = Boolean(getStoredToken());
  const topics = [...new Set(resourceEntries.map((entry) => entry.topic).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
  const today = formatLocalIsoDate();

  root.innerHTML = `
    ${isOwner
      ? `<div class="resources-toolbar-row">
           <div class="resources-owner-actions">
             <button type="button" class="resource-new-row-btn${isAddingRow ? " is-active" : ""}" data-add-row-toggle>
               ${isAddingRow ? "Cancel" : "+ New Row"}
             </button>
             <button type="button" class="resource-lock-btn is-unlocked" data-owner-logout title="Lock owner mode">
               <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>
               <span>Lock</span>
             </button>
           </div>
         </div>`
      : ""}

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

  const editRowHtml = (entry, index) => {
    const values = editDraft || entry;
    return `
    <tr class="resource-inline-row" data-edit-row="${index}">
      <td class="resource-col-date">
        <input class="resource-cell-input" type="date" name="date" value="${escapeHtml(values.date)}" aria-label="Date" required>
      </td>
      <td class="resource-col-topic">
        <input class="resource-cell-input" type="text" name="topic" list="resource-topic-list" value="${escapeHtml(values.topic)}" aria-label="Tag" required>
      </td>
      <td class="resource-col-title">
        <div class="resource-cell-stack">
          <input class="resource-cell-input" type="text" name="title" value="${escapeHtml(values.title)}" aria-label="Title" required>
          <input class="resource-cell-input is-url" type="url" name="url" value="${escapeHtml(values.url || "")}" aria-label="URL" required>
        </div>
      </td>
      <td class="resource-col-notes">
        <input class="resource-cell-input" type="text" name="notes" value="${escapeHtml(values.notes || "")}" aria-label="Notes">
      </td>
      <td class="resource-col-actions">
        <div class="resource-inline-actions">
          <button type="button" class="resource-save-btn" data-save-edit="${index}" ${isSaving ? "disabled" : ""}>${isSaving ? "..." : "Save"}</button>
          <button type="button" class="resource-cancel-btn" data-cancel-edit="${index}" ${isSaving ? "disabled" : ""}>×</button>
        </div>
      </td>
    </tr>
  `;
  };

  const renderRow = (entry, index) => {
    if (isOwner && editingIndex === index) return editRowHtml(entry, index);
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
        <td class="resource-col-topic"><span class="resource-topic-pill">${escapeHtml(entry.topic)}</span></td>
        <td class="resource-col-title">${resourceCell}</td>
        <td class="resource-col-notes">${entry.notes ? escapeHtml(entry.notes) : '<span class="resource-muted">-</span>'}</td>
        ${isOwner ? `<td class="resource-col-actions">
          <div class="resource-inline-actions">
            <button type="button" class="resource-edit-btn" data-edit-index="${index}" title="Edit row" aria-label="Edit ${escapeHtml(entry.title)}">Edit</button>
            <button type="button" class="resource-delete-btn" data-delete-index="${index}" title="Delete row" aria-label="Delete ${escapeHtml(entry.title)}">×</button>
          </div>
        </td>` : ""}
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

  const wireEditRow = () => {
    const index = editingIndex;
    const row = tbody.querySelector("[data-edit-row]");
    if (!row || index === null) return;

    const submitEditRow = async () => {
      const date = row.querySelector('input[name="date"]').value.trim() || today;
      const topic = row.querySelector('input[name="topic"]').value.trim();
      const title = row.querySelector('input[name="title"]').value.trim();
      const urlRaw = row.querySelector('input[name="url"]').value.trim();
      const notes = row.querySelector('input[name="notes"]').value.trim();
      const url = sanitizeUrl(urlRaw);

      if (!topic || !title || !url) {
        editDraft = { date, topic, title, url: urlRaw, notes };
        statusMessage = { kind: "error", text: "Please fill Tag, Title, and a valid https:// URL." };
        renderResourcesUI(root);
        return;
      }

      const token = getStoredToken();
      if (!token) return;

      isSaving = true;
      statusMessage = null;
      const saveBtn = row.querySelector("[data-save-edit]");
      if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.textContent = "Saving...";
      }

      try {
        const updated = { date, topic, title, url, notes };
        const nextEntries = resourceEntries
          .map((entry, i) => (i === index ? updated : entry))
          .sort((a, b) => new Date(b.date) - new Date(a.date));

        await commitRepoResources(token, nextEntries, `update resource: ${title}`);
        resourceEntries = nextEntries;
        editingIndex = null;
        editDraft = null;
        isSaving = false;
        statusMessage = { kind: "ok", text: `Updated "${title}" and pushed to GitHub! Live site updates in ~30s.` };
        renderResourcesUI(root);
      } catch (err) {
        editDraft = { date, topic, title, url: urlRaw, notes };
        isSaving = false;
        statusMessage = { kind: "error", text: `Update failed: ${err.message}` };
        renderResourcesUI(root);
      }
    };

    row.querySelector("[data-save-edit]").addEventListener("click", submitEditRow);
    row.querySelector("[data-cancel-edit]").addEventListener("click", () => {
      editingIndex = null;
      editDraft = null;
      statusMessage = null;
      renderResourcesUI(root);
    });
    row.querySelectorAll("input").forEach((input) => {
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          submitEditRow();
        } else if (event.key === "Escape") {
          editingIndex = null;
          editDraft = null;
          statusMessage = null;
          renderResourcesUI(root);
        }
      });
    });

    const titleInput = row.querySelector('input[name="title"]');
    if (titleInput) titleInput.focus();
  };

  const refreshTable = () => {
    renderResourceStats();

    const rowsHtml = resourceEntries.length
      ? resourceEntries.map((entry, index) => renderRow(entry, index)).join("")
      : (isAddingRow ? "" : `<tr><td colspan="${isOwner ? 5 : 4}" class="resources-empty">No resources yet.</td></tr>`);

    tbody.innerHTML = (isOwner && isAddingRow ? inlineRowHtml() : "") + rowsHtml;

    if (isOwner && isAddingRow) wireInlineRow();
    if (isOwner && editingIndex !== null) wireEditRow();

    if (isOwner) {
      tbody.querySelectorAll("[data-edit-index]").forEach((btn) => {
        btn.addEventListener("click", () => {
          editingIndex = Number(btn.dataset.editIndex);
          editDraft = null;
          isAddingRow = false;
          statusMessage = null;
          renderResourcesUI(root);
        });
      });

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
            if (editingIndex !== null) {
              editingIndex = editingIndex === idx ? null : editingIndex > idx ? editingIndex - 1 : editingIndex;
            }
            editDraft = null;
            statusMessage = { kind: "ok", text: `Deleted "${target.title}" from GitHub.` };
            renderResourcesUI(root);
          } catch (err) {
            statusMessage = { kind: "error", text: `Delete failed: ${err.message}` };
            renderResourcesUI(root);
          }
        });
      });
    }
  };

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
      editingIndex = null;
      editDraft = null;
      statusMessage = null;
      renderResourcesUI(root);
    });
  }

  const logoutBtn = root.querySelector("[data-owner-logout]");
  if (logoutBtn) {
    logoutBtn.addEventListener("click", () => {
      clearStoredToken();
      isAddingRow = false;
      editingIndex = null;
      editDraft = null;
      isAuthPanelOpen = false;
      statusMessage = null;
      renderResourcesUI(root);
    });
  }

  if (!shortcutWired) {
    shortcutWired = true;
    document.addEventListener("keydown", (event) => {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "e" && !getStoredToken()) {
        event.preventDefault();
        isAuthPanelOpen = !isAuthPanelOpen;
        statusMessage = null;
        renderResourcesUI(root);
      }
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
