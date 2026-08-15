/* ===================== Conta, administração e suporte =====================
   Esse arquivo é o pedaço reaproveitado do ShopStock (gestão de lojas): as telas de
   Aprovações, Usuários, Tickets, o aviso de trial expirado, o badge da conta no menu, os
   toasts e as notificações de resposta em ticket. Ele não sabe nada sobre calendário —
   por isso ficou separado do app.js, que cuida só de estudos e revisões. */

function renderAprovacoesPanel() {
  const panel = document.createElement("section");
  panel.className = "panel";
  panel.innerHTML = `
    <header class="panel-header">
      <div>
        <h1 class="page-title">Aprovações</h1>
        <p class="panel-sub">Cadastros aguardando sua aprovação pra poder entrar no sistema.</p>
      </div>
    </header>
    <div id="aprovacoes-body"><div class="empty-state">Carregando...</div></div>
  `;

  const body = panel.querySelector("#aprovacoes-body");

  async function load() {
    body.innerHTML = `<div class="empty-state">Carregando...</div>`;
    try {
      const res = await fetch("/api/admin/pending");
      if (!res.ok) throw new Error("HTTP " + res.status);
      const { pending: users } = await res.json();
      if (!users || users.length === 0) {
        body.innerHTML = `<div class="empty-state">Nenhum cadastro pendente no momento.</div>`;
        return;
      }
      const table = document.createElement("table");
      table.className = "data-table";
      table.innerHTML = `
        <thead><tr><th>E-mail</th><th>Cadastrado em</th><th></th></tr></thead>
        <tbody></tbody>
      `;
      const tbody = table.querySelector("tbody");
      users.forEach(u => {
        const tr = document.createElement("tr");
        const data = new Date(u.created_at).toLocaleString("pt-BR");
        tr.innerHTML = `
          <td>${escapeHtml(u.email)}</td>
          <td>${data}</td>
          <td class="row-actions">
            <button class="primary-btn small" data-action="approve" data-id="${u.id}">Aprovar</button>
            <button class="ghost-btn small" data-action="reject" data-id="${u.id}">Rejeitar</button>
          </td>
        `;
        tbody.appendChild(tr);
      });
      const wrap = document.createElement("div");
      wrap.className = "table-wrap";
      wrap.appendChild(table);
      body.innerHTML = "";
      body.appendChild(wrap);

      body.querySelectorAll('[data-action="approve"], [data-action="reject"]').forEach(btn => {
        btn.addEventListener("click", async () => {
          const action = btn.dataset.action === "approve" ? "approve" : "reject";
          btn.disabled = true;
          try {
            const res = await fetch("/api/admin/approve", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ userId: btn.dataset.id, action }),
            });
            if (!res.ok) throw new Error("HTTP " + res.status);
            showToast(action === "approve" ? "Cadastro aprovado." : "Cadastro rejeitado.");
            load();
          } catch (e) {
            console.error(e);
            showToast("⚠ Não foi possível concluir a ação.");
            btn.disabled = false;
          }
        });
      });
    } catch (e) {
      console.error(e);
      body.innerHTML = `<div class="empty-state">Não foi possível carregar os pendentes agora.</div>`;
    }
  }

  load();
  return panel;
}

function renderPremiumLockPanel() {
  const panel = document.createElement("section");
  panel.className = "panel";
  panel.innerHTML = `
    <div class="empty-state premium-lock">
      <p class="premium-lock-title">🔒 Seu período de teste acabou</p>
      <p class="panel-sub">Fale com o administrador pra continuar usando essa área.</p>
      <button class="primary-btn" id="btn-request-premium">✨ Torne-se premium</button>
    </div>
  `;
  panel.querySelector("#btn-request-premium").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "Enviando...";
    await requestPremium();
    btn.disabled = false;
    btn.textContent = "✨ Torne-se premium";
  });
  return panel;
}

function renderUsuariosPanel() {
  const panel = document.createElement("section");
  panel.className = "panel";
  panel.innerHTML = `
    <header class="panel-header">
      <div>
        <h1 class="page-title">Usuários</h1>
        <p class="panel-sub">Todos os cadastros da plataforma — status, trial e bloqueio.</p>
      </div>
    </header>
    <div id="usuarios-body"><div class="empty-state">Carregando...</div></div>
  `;

  const body = panel.querySelector("#usuarios-body");

  function fmtData(v) {
    return v ? new Date(v).toLocaleString("pt-BR") : "—";
  }

  function statusLabel(u) {
    if (u.status === "pending") return "Pendente";
    if (u.status === "rejected") return "Rejeitado";
    if (u.blocked_at) return "Bloqueado";
    if (u.trial_ends_at && new Date(u.trial_ends_at) < new Date()) return "Trial expirado";
    return "Ativo";
  }

  async function runAction(btn, userId, act, extra) {
    btn.disabled = true;
    try {
      const res = await fetch("/api/admin/user-action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, action: act, ...extra }),
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      await load();
      return true;
    } catch (e) {
      console.error(e);
      showToast("⚠ Não foi possível concluir a ação.");
      btn.disabled = false;
      return false;
    }
  }

  async function load() {
    body.innerHTML = `<div class="empty-state">Carregando...</div>`;
    try {
      const res = await fetch("/api/admin/users");
      if (!res.ok) throw new Error("HTTP " + res.status);
      const { users } = await res.json();
      if (!users || users.length === 0) {
        body.innerHTML = `<div class="empty-state">Nenhum usuário cadastrado ainda.</div>`;
        return;
      }

      const table = document.createElement("table");
      table.className = "data-table";
      table.innerHTML = `
        <thead>
          <tr>
            <th>E-mail</th>
            <th>Status</th>
            <th>Cadastrado em</th>
            <th>Último acesso</th>
            <th>Trial até</th>
            <th></th>
          </tr>
        </thead>
        <tbody></tbody>
      `;
      const tbody = table.querySelector("tbody");

      users.forEach(u => {
        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td>${escapeHtml(u.email)}</td>
          <td>${statusLabel(u)}</td>
          <td>${fmtData(u.created_at)}</td>
          <td>${fmtData(u.last_seen_at)}</td>
          <td>${fmtData(u.trial_ends_at)}</td>
          <td class="usuarios-actions row-actions"></td>
        `;

        const actionsCell = tr.querySelector(".usuarios-actions");
        if (u.status === "approved") {
          const btn7 = document.createElement("button");
          btn7.className = "ghost-btn small";
          btn7.textContent = "+7 dias trial";
          btn7.addEventListener("click", () => runAction(btn7, u.id, "extend_trial", { days: 7 }));
          actionsCell.appendChild(btn7);

          const btn30 = document.createElement("button");
          btn30.className = "ghost-btn small";
          btn30.textContent = "+30 dias trial";
          btn30.addEventListener("click", () => runAction(btn30, u.id, "extend_trial", { days: 30 }));
          actionsCell.appendChild(btn30);

          const btnExpire = document.createElement("button");
          btnExpire.className = "ghost-btn small";
          btnExpire.textContent = "Expirar trial agora";
          btnExpire.title = "Força o trial pro passado — útil pra testar o bloqueio das abas";
          btnExpire.addEventListener("click", () => {
            if (!confirm("Expirar o trial desse usuário agora? As abas dele ficam travadas imediatamente.")) return;
            runAction(btnExpire, u.id, "expire_trial");
          });
          actionsCell.appendChild(btnExpire);

          const btnClear = document.createElement("button");
          btnClear.className = "ghost-btn small";
          btnClear.textContent = "Remover limite de trial";
          btnClear.addEventListener("click", () => runAction(btnClear, u.id, "clear_trial"));
          actionsCell.appendChild(btnClear);

          const btnBlock = document.createElement("button");
          btnBlock.className = "ghost-btn small";
          btnBlock.textContent = u.blocked_at ? "Desbloquear" : "Bloquear";
          btnBlock.addEventListener("click", () => {
            if (!confirm(u.blocked_at ? "Desbloquear esse usuário?" : "Bloquear o acesso desse usuário?")) return;
            runAction(btnBlock, u.id, u.blocked_at ? "unblock" : "block");
          });
          actionsCell.appendChild(btnBlock);
        } else {
          actionsCell.textContent = "—";
        }

        tbody.appendChild(tr);
      });

      const wrap = document.createElement("div");
      wrap.className = "table-wrap";
      wrap.appendChild(table);
      body.innerHTML = "";
      body.appendChild(wrap);
    } catch (e) {
      console.error(e);
      body.innerHTML = `<div class="empty-state">Não foi possível carregar os usuários agora.</div>`;
    }
  }

  load();
  return panel;
}

function renderTicketsPanel() {
  const panel = document.createElement("section");
  panel.className = "panel";
  panel.innerHTML = `
    <header class="panel-header">
      <div>
        <h1 class="page-title">Tickets</h1>
        <p class="panel-sub">Conversas com usuários bloqueados ou que usaram o botão de suporte.</p>
      </div>
    </header>
    <div id="tickets-body"><div class="empty-state">Carregando...</div></div>
  `;

  const body = panel.querySelector("#tickets-body");

  function fmtData(v) {
    return v ? new Date(v).toLocaleString("pt-BR") : "—";
  }

  async function load() {
    body.innerHTML = `<div class="empty-state">Carregando...</div>`;
    try {
      const res = await fetch("/api/admin/tickets");
      if (!res.ok) throw new Error("HTTP " + res.status);
      const { tickets } = await res.json();
      if (!tickets || tickets.length === 0) {
        body.innerHTML = `<div class="empty-state">Nenhum ticket enviado ainda.</div>`;
        return;
      }

      const list = document.createElement("div");
      list.className = "tickets-list";

      tickets.forEach(t => {
        const awaitingReply = t.status === "open" && t.last_message_sender === "user";
        const card = document.createElement("div");
        card.className = "ticket-card" + (t.status === "closed" ? " closed" : "") + (awaitingReply ? " awaiting" : "");
        card.innerHTML = `
          <div class="ticket-card-header">
            <div>
              <strong>${escapeHtml(t.user_email)}</strong>
              <span class="ticket-status ${t.status}">${t.status === "open" ? "Aberto" : "Resolvido"}</span>
              ${awaitingReply ? `<span class="ticket-status awaiting">✉ Aguardando resposta</span>` : ""}
            </div>
            <span class="ticket-date">${fmtData(t.last_message_at || t.created_at)}</span>
          </div>
          ${t.subject ? `<p class="ticket-subject">${escapeHtml(t.subject)}</p>` : ""}
          <div class="row-actions"></div>
          <div class="ticket-thread-slot"></div>
        `;

        const actions = card.querySelector(".row-actions");
        const threadSlot = card.querySelector(".ticket-thread-slot");
        let threadOpen = false;

        const btnToggle = document.createElement("button");
        btnToggle.className = "ghost-btn small";
        btnToggle.textContent = "Ver conversa";
        btnToggle.addEventListener("click", async () => {
          threadOpen = !threadOpen;
          btnToggle.textContent = threadOpen ? "Fechar conversa" : "Ver conversa";
          if (threadOpen) {
            await renderTicketThread(threadSlot, t, { isAdmin: true, onReply: load });
          } else {
            threadSlot.innerHTML = "";
          }
        });
        actions.appendChild(btnToggle);

        const btnStatus = document.createElement("button");
        btnStatus.className = "ghost-btn small";
        btnStatus.textContent = t.status === "open" ? "Marcar como resolvido" : "Reabrir";
        btnStatus.addEventListener("click", async () => {
          btnStatus.disabled = true;
          try {
            const res = await fetch("/api/admin/ticket-action", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ticketId: t.id, action: t.status === "open" ? "close" : "reopen" }),
            });
            if (!res.ok) throw new Error("HTTP " + res.status);
            load();
          } catch (e) {
            console.error(e);
            showToast("⚠ Não foi possível concluir a ação.");
            btnStatus.disabled = false;
          }
        });
        actions.appendChild(btnStatus);

        const btnDelete = document.createElement("button");
        btnDelete.className = "ghost-btn small";
        btnDelete.textContent = "Excluir";
        btnDelete.addEventListener("click", async () => {
          if (!confirm(`Excluir esse ticket de ${t.user_email} e toda a conversa? Não dá pra desfazer.`)) return;
          btnDelete.disabled = true;
          try {
            const res = await fetch("/api/admin/ticket-action", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ticketId: t.id, action: "delete" }),
            });
            if (!res.ok) throw new Error("HTTP " + res.status);
            load();
          } catch (e) {
            console.error(e);
            showToast("⚠ Não foi possível excluir o ticket.");
            btnDelete.disabled = false;
          }
        });
        actions.appendChild(btnDelete);

        list.appendChild(card);
      });

      body.innerHTML = "";
      body.appendChild(list);
    } catch (e) {
      console.error(e);
      body.innerHTML = `<div class="empty-state">Não foi possível carregar os tickets agora.</div>`;
    }
  }

  load();
  return panel;
}

/* ===================== Suporte: conversa de ticket (compartilhado admin/usuário) ===================== */

// Renderiza a conversa (mensagens + caixa de resposta) de um ticket dentro de `container`.
// Usado tanto na aba Tickets do admin quanto no lado do usuário (botão flutuante e tela de
// conta bloqueada), então a perspectiva de "minha mensagem" muda conforme opts.isAdmin.
async function renderTicketThread(container, ticket, opts) {
  opts = opts || {};
  const isAdmin = !!opts.isAdmin;

  container.innerHTML = `<div class="empty-state">Carregando conversa...</div>`;

  let data;
  try {
    const res = await fetch("/api/tickets/messages?ticketId=" + encodeURIComponent(ticket.id));
    if (!res.ok) throw new Error("HTTP " + res.status);
    data = await res.json();
  } catch (e) {
    console.error(e);
    container.innerHTML = `<div class="empty-state">Não foi possível carregar a conversa.</div>`;
    return;
  }

  const thread = document.createElement("div");
  thread.className = "ticket-thread";

  const bubbles = document.createElement("div");
  bubbles.className = "ticket-bubbles";
  (data.messages || []).forEach(m => {
    const mine = isAdmin ? m.sender === "admin" : m.sender === "user";
    const bubble = document.createElement("div");
    bubble.className = "ticket-bubble" + (mine ? " mine" : " theirs");
    bubble.innerHTML = `
      <div class="ticket-bubble-meta">${m.sender === "admin" ? "Administrador" : "Você"} · ${new Date(m.created_at).toLocaleString("pt-BR")}</div>
      <div class="ticket-bubble-text"></div>
    `;
    bubble.querySelector(".ticket-bubble-text").textContent = m.message;
    bubbles.appendChild(bubble);
  });
  thread.appendChild(bubbles);

  // Ticket resolvido: usuário não digita mais nada aqui (evita reabrir sem querer — precisa
  // abrir um ticket novo). O admin continua podendo responder mesmo depois de resolver.
  const isClosed = (data.ticket && data.ticket.status) === "closed";
  if (isClosed && !isAdmin) {
    const note = document.createElement("p");
    note.className = "auth-hint";
    note.style.marginTop = "0";
    note.textContent = "Esse ticket foi marcado como resolvido. Se precisar de mais alguma coisa, abra um novo ticket.";
    thread.appendChild(note);
    container.innerHTML = "";
    container.appendChild(thread);
    bubbles.scrollTop = bubbles.scrollHeight;
    return;
  }

  const form = document.createElement("form");
  form.className = "ticket-reply-form";
  form.innerHTML = `
    <textarea placeholder="Escrever uma resposta..." rows="2" maxlength="256" required></textarea>
    <button type="submit" class="primary-btn small">Enviar</button>
  `;
  const textarea = form.querySelector("textarea");
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const message = textarea.value.trim();
    if (!message) return;
    const btn = form.querySelector("button");
    btn.disabled = true;
    try {
      const res = await fetch("/api/tickets/reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticketId: ticket.id, message }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        if (errData.error === "ticket_closed") {
          // O ticket foi resolvido entre o momento em que a tela abriu e o envio — recarrega
          // a conversa pra mostrar o aviso em vez da caixa de resposta.
          showToast(errData.message || "Esse ticket já foi resolvido.");
          await renderTicketThread(container, ticket, opts);
          return;
        }
        throw new Error("HTTP " + res.status);
      }
      textarea.value = "";
      await renderTicketThread(container, ticket, opts);
      if (opts.onReply) opts.onReply();
    } catch (err) {
      console.error(err);
      showToast("⚠ Não foi possível enviar a resposta.");
    } finally {
      btn.disabled = false;
    }
  });
  thread.appendChild(form);

  container.innerHTML = "";
  container.appendChild(thread);
  bubbles.scrollTop = bubbles.scrollHeight;
}

/* ===================== Suporte: botão flutuante + "Meus tickets" (lado do usuário) ===================== */

function renderFloatingTicketButton() {
  if (document.getElementById("floating-ticket-btn")) return;

  const btn = document.createElement("button");
  btn.id = "floating-ticket-btn";
  btn.className = "floating-ticket-btn";
  btn.title = "Falar com o suporte";
  btn.innerHTML = `💬<span class="floating-ticket-badge" id="floating-ticket-badge" hidden>!</span>`;
  btn.addEventListener("click", () => openSupportModal());
  document.body.appendChild(btn);
}

// Mostra/esconde o "!" no botão flutuante — usado em vez de toast pro usuário, porque o
// toast some rápido demais e a pessoa não via que tinha resposta nova.
function setFloatingTicketBadge(show) {
  const badge = document.getElementById("floating-ticket-badge");
  if (badge) badge.hidden = !show;
}

async function openSupportModal() {
  if (document.getElementById("ticket-modal-backdrop")) return;
  setFloatingTicketBadge(false);

  const backdrop = document.createElement("div");
  backdrop.id = "ticket-modal-backdrop";
  backdrop.className = "ticket-modal-backdrop";
  backdrop.innerHTML = `
    <div class="ticket-modal">
      <h3>Falar com o suporte</h3>
      <div id="support-modal-body"><div class="empty-state">Carregando...</div></div>
    </div>
  `;
  document.body.appendChild(backdrop);
  backdrop.addEventListener("click", e => { if (e.target === backdrop) backdrop.remove(); });

  const modalBody = backdrop.querySelector("#support-modal-body");

  function renderNewTicketForm() {
    modalBody.innerHTML = `
      <form id="ticket-modal-form" class="auth-form">
        <label>Assunto (opcional)<input type="text" id="ticket-modal-subject" maxlength="200"></label>
        <label>Mensagem<textarea id="ticket-modal-message" required maxlength="256" rows="4" style="width:100%; font-family:inherit; padding:8px; border-radius:8px;"></textarea></label>
        <div class="row-actions" style="justify-content:flex-end;">
          <button type="button" class="ghost-btn small" id="ticket-modal-cancel">Cancelar</button>
          <button type="submit" class="primary-btn small" id="ticket-modal-submit">Enviar</button>
        </div>
      </form>
    `;
    modalBody.querySelector("#ticket-modal-cancel").addEventListener("click", () => backdrop.remove());
    modalBody.querySelector("#ticket-modal-form").addEventListener("submit", async e => {
      e.preventDefault();
      const subject = modalBody.querySelector("#ticket-modal-subject").value.trim();
      const message = modalBody.querySelector("#ticket-modal-message").value.trim();
      const submitBtn = modalBody.querySelector("#ticket-modal-submit");
      submitBtn.disabled = true;
      submitBtn.textContent = "Enviando...";
      try {
        const res = await fetch("/api/tickets/create", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ subject, message }),
        });
        if (!res.ok) throw new Error("HTTP " + res.status);
        backdrop.remove();
        showToast("Ticket enviado! O administrador vai analisar em breve.");
      } catch (err) {
        console.error(err);
        submitBtn.disabled = false;
        submitBtn.textContent = "Enviar";
        showToast("⚠ Não foi possível enviar o ticket agora.");
      }
    });
  }

  async function renderMyTickets() {
    modalBody.innerHTML = `<div class="empty-state">Carregando...</div>`;
    let tickets = [];
    try {
      const res = await fetch("/api/tickets/mine");
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      tickets = data.tickets || [];
    } catch (e) {
      console.error(e);
    }

    modalBody.innerHTML = "";

    const newBtn = document.createElement("button");
    newBtn.className = "ghost-btn small";
    newBtn.textContent = "+ Novo ticket";
    newBtn.style.marginBottom = "12px";
    newBtn.addEventListener("click", renderNewTicketForm);
    modalBody.appendChild(newBtn);

    if (tickets.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "Você ainda não abriu nenhum ticket.";
      modalBody.appendChild(empty);
      return;
    }

    const list = document.createElement("div");
    list.className = "tickets-list";
    tickets.forEach(t => {
      const newReply = t.status === "open" && t.last_message_sender === "admin";
      const card = document.createElement("div");
      card.className = "ticket-card" + (t.status === "closed" ? " closed" : "") + (newReply ? " awaiting" : "");
      card.innerHTML = `
        <div class="ticket-card-header">
          <div>
            <strong>${escapeHtml(t.subject || "(sem assunto)")}</strong>
            <span class="ticket-status ${t.status}">${t.status === "open" ? "Aberto" : "Resolvido"}</span>
            ${newReply ? `<span class="ticket-status awaiting">✉ Nova resposta</span>` : ""}
          </div>
          <span class="ticket-date">${new Date(t.last_message_at || t.created_at).toLocaleString("pt-BR")}</span>
        </div>
        <div class="ticket-thread-slot"></div>
      `;
      renderTicketThread(card.querySelector(".ticket-thread-slot"), t, { isAdmin: false });
      list.appendChild(card);
    });
    modalBody.appendChild(list);
  }

  renderMyTickets();
}


/* ===================== Toast ===================== */

let toastTimer = null;
function showToast(msg) {
  let el = document.querySelector(".toast");
  if (!el) {
    el = document.createElement("div");
    el.className = "toast";
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
}

// Mini confirmação flutuante ancorada no botão que foi clicado (ex: o "×" de excluir uma
// linha), em vez do confirm() nativo do navegador — menos intrusivo, some clicando fora ou
// em "Não", e deixa excluir vários itens em sequência sem interromper o fluxo toda hora.
function confirmPopover(anchorBtn, message, onConfirm) {
  document.querySelectorAll(".confirm-popover").forEach(p => p.remove());

  const pop = document.createElement("div");
  pop.className = "confirm-popover";
  pop.innerHTML = `
    <p>${escapeHtml(message)}</p>
    <div class="confirm-popover-actions">
      <button type="button" class="ghost-btn small" data-act="no">Não</button>
      <button type="button" class="primary-btn small" data-act="yes">Sim</button>
    </div>
  `;
  document.body.appendChild(pop);

  const rect = anchorBtn.getBoundingClientRect();
  const popRect = pop.getBoundingClientRect();
  let left = rect.right - popRect.width;
  if (left < 8) left = 8;
  if (left + popRect.width > window.innerWidth - 8) left = window.innerWidth - popRect.width - 8;
  let top = rect.bottom + 6;
  if (top + popRect.height > window.innerHeight - 8) top = rect.top - popRect.height - 6;
  pop.style.left = `${Math.max(8, left)}px`;
  pop.style.top = `${Math.max(8, top)}px`;

  function close() {
    pop.remove();
    document.removeEventListener("mousedown", onOutside, true);
    document.removeEventListener("keydown", onKey, true);
  }
  function onOutside(e) {
    if (!pop.contains(e.target) && e.target !== anchorBtn) close();
  }
  function onKey(e) {
    if (e.key === "Escape") close();
  }
  // Registra o listener de "clicar fora" só depois desse mesmo clique terminar de propagar,
  // senão o próprio clique que abriu o popover já fecharia ele na hora.
  setTimeout(() => {
    document.addEventListener("mousedown", onOutside, true);
    document.addEventListener("keydown", onKey, true);
  }, 0);

  pop.querySelector('[data-act="no"]').addEventListener("click", close);
  pop.querySelector('[data-act="yes"]').addEventListener("click", () => {
    close();
    onConfirm();
  });
}

/* ===================== Suporte: notificação de novas mensagens em tickets ===================== */
// Não temos WebSocket/push aqui (é tudo functions serverless, sem servidor persistente), então a
// "notificação em tempo real" é feita com polling: a cada 20s a gente confere se chegou
// mensagem nova de "quem não é você" (admin checa mensagens do usuário, usuário checa
// mensagens do admin) e, se sim, toca um som e mostra um aviso. O que já foi visto fica
// guardado no localStorage pra sobreviver a um F5 e não tocar som pra conversa antiga.

const TICKET_SEEN_KEY_PREFIX = "medagenda_ticket_seen_";
const TICKET_BOOTSTRAP_KEY = "medagenda_ticket_notify_bootstrapped";

function getTicketSeenAt(ticketId) {
  try { return localStorage.getItem(TICKET_SEEN_KEY_PREFIX + ticketId); } catch (e) { return null; }
}
function setTicketSeenAt(ticketId, iso) {
  try { localStorage.setItem(TICKET_SEEN_KEY_PREFIX + ticketId, iso); } catch (e) {}
}

// Bipe estilo MSN: dois tons curtos, gerados na hora (sem precisar de arquivo de áudio).
function playNotificationSound() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const start = ctx.currentTime;
    [[880, 0], [1318.5, 0.13]].forEach(([freq, delay]) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, start + delay);
      gain.gain.exponentialRampToValueAtTime(0.28, start + delay + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + delay + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start + delay);
      osc.stop(start + delay + 0.24);
    });
    setTimeout(() => ctx.close(), 500);
  } catch (e) {
    console.error("[notify] falha ao tocar som:", e);
  }
}

let _ticketPollBusy = false;

async function pollTicketNotifications(opts) {
  opts = opts || {};
  if (_ticketPollBusy) return;
  _ticketPollBusy = true;
  try {
    const isAdmin = !!window.isAdmin;
    const res = await fetch(isAdmin ? "/api/admin/tickets" : "/api/tickets/mine");
    if (!res.ok) return;
    const data = await res.json();
    const tickets = data.tickets || [];
    const otherSender = isAdmin ? "user" : "admin";
    const updated = [];

    // Só a primeiríssima checagem desse navegador (desde que esse recurso existe) é "muda":
    // estabelece a linha de base sem avisar, pra não disparar som por causa de conversa que
    // já existia antes. A partir da segunda checagem em diante, qualquer ticket novo (que
    // ainda não tem registro de "visto") ou mensagem nova já conta como novidade de verdade
    // — inclusive um ticket criado agora mesmo, que é exatamente o caso que queremos avisar.
    let bootstrapped = true;
    try { bootstrapped = localStorage.getItem(TICKET_BOOTSTRAP_KEY) === "1"; } catch (e) {}

    tickets.forEach(t => {
      if (!t.last_message_at) return;
      const seen = getTicketSeenAt(t.id);

      if (!bootstrapped) {
        setTicketSeenAt(t.id, t.last_message_at);
        return;
      }

      if (t.last_message_sender !== otherSender) {
        // Não é "do outro lado", mas ainda assim atualiza a régua de comparação se avançou,
        // senão uma mensagem sua/dele mais antiga pode contar como "nova" depois.
        if (!seen || new Date(t.last_message_at) > new Date(seen)) setTicketSeenAt(t.id, t.last_message_at);
        return;
      }

      if (!seen || new Date(t.last_message_at) > new Date(seen)) {
        updated.push(t);
        setTicketSeenAt(t.id, t.last_message_at);
      }
    });

    if (!bootstrapped) {
      try { localStorage.setItem(TICKET_BOOTSTRAP_KEY, "1"); } catch (e) {}
    }

    if (updated.length > 0) {
      playNotificationSound();
      if (isAdmin) {
        showToast(updated.length === 1
          ? `✉ Nova mensagem de ${updated[0].user_email} no ticket`
          : `✉ Novas mensagens em ${updated.length} tickets`);
      } else {
        // Pro usuário, sem toast (sumia rápido demais e passava despercebido) — só o "!"
        // no botão flutuante, que fica até ele abrir o suporte e ver a resposta.
        setFloatingTicketBadge(true);
      }
      if (opts.onNewMessages) opts.onNewMessages(updated);
    }
  } catch (e) {
    console.error("[notify] falha ao checar novas mensagens:", e);
  } finally {
    _ticketPollBusy = false;
  }
}

let _ticketPollTimer = null;
let _ticketPollOpts = null;

// 60s em vez de 20s: pra notificação de ticket (que não é chat em tempo real) não faz
// diferença perceptível, mas gera um terço das chamadas às functions.
const TICKET_POLL_INTERVAL_MS = 60000;

function startTicketNotifications(opts) {
  _ticketPollOpts = opts || {};
  if (_ticketPollTimer) clearInterval(_ticketPollTimer);
  pollTicketNotifications(_ticketPollOpts);
  if (!document.hidden) {
    _ticketPollTimer = setInterval(() => pollTicketNotifications(_ticketPollOpts), TICKET_POLL_INTERVAL_MS);
  }
}

// Com a aba em segundo plano (pessoa trocou de aba, minimizou, etc.) não tem por que
// continuar batendo no banco de minuto em minuto — é isso que mantém o banco "acordado"
// sem necessidade e pesa na fatura do Neon (que dorme sozinho depois de alguns minutos
// sem nenhuma consulta). Pausa o polling nesse caso e retoma — com uma checagem imediata,
// pra não perder nada que tenha chegado enquanto a aba estava escondida — quando a pessoa
// volta a olhar pra aba.
document.addEventListener("visibilitychange", () => {
  if (!_ticketPollOpts) return; // notificações ainda não foram iniciadas (ex: tela de login)
  if (document.hidden) {
    if (_ticketPollTimer) {
      clearInterval(_ticketPollTimer);
      _ticketPollTimer = null;
    }
  } else {
    pollTicketNotifications(_ticketPollOpts);
    if (!_ticketPollTimer) {
      _ticketPollTimer = setInterval(() => pollTicketNotifications(_ticketPollOpts), TICKET_POLL_INTERVAL_MS);
    }
  }
});

/* ===================== Helpers ===================== */

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
}
function escapeAttr(str) {
  return escapeHtml(str);
}

function renderAccountBadge() {
  const hint = document.getElementById("current-user-hint");
  if (!hint) return;

  const email = window.userEmail || "";
  const initial = escapeHtml((email.trim().charAt(0) || "?").toUpperCase());

  // com o menu recolhido (só ícones) não cabe o texto todo — mostra só a inicial do
  // e-mail num círculo e o ícone de status (coroinha/relógio/cadeado) centralizado, sem
  // texto. Com o menu aberto continua exatamente como antes (e-mail completo + texto do
  // status). O e-mail completo fica disponível no "title" (tooltip ao passar o mouse).
  function render(emailLine, accessClass, accessIcon, accessLabelHtml) {
    hint.innerHTML = `
      <div class="account-compact" title="${escapeAttr(email)}">
        <span class="account-avatar">${initial}</span>
        <span class="account-access compact-icon ${accessClass}">${accessIcon}</span>
      </div>
      <div class="account-full">
        <span class="account-email">${emailLine}</span>
        <span class="account-access ${accessClass}">${accessIcon} ${accessLabelHtml}</span>
      </div>
    `;
  }

  if (window.isAdmin) {
    render(`${escapeHtml(email)} · admin`, "premium", "👑", "Premium");
    return;
  }

  if (!window.trialEndsAt) {
    render(escapeHtml(email), "premium", "👑", "Premium");
    return;
  }

  const trialDate = new Date(window.trialEndsAt);
  const diasRestantes = Math.ceil((trialDate - new Date()) / (1000 * 60 * 60 * 24));

  if (window.hasAccess) {
    render(
      escapeHtml(email),
      "trial",
      "🕐",
      `Trial: ${diasRestantes} dia${diasRestantes === 1 ? "" : "s"} restante${diasRestantes === 1 ? "" : "s"}`
    );
  } else {
    render(escapeHtml(email), "expired", "🔒", `Trial expirado — <a href="#" id="account-upgrade-link">torne-se premium</a>`);
    const link = document.getElementById("account-upgrade-link");
    if (link) link.addEventListener("click", e => { e.preventDefault(); requestPremium(); });
  }
}

async function requestPremium() {
  try {
    await fetch("/api/tickets/request-premium", { method: "POST" });
  } catch (e) {
    console.error(e);
  }
  alert("Pedido enviado! O administrador foi avisado e vai entrar em contato em breve.");
}

