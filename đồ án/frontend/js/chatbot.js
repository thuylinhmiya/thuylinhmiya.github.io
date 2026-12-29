(() => {
  const MAX_HISTORY = 24;
  const chatHistory = [];
  let isOpen = false;
  let isSending = false;

  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));

  function formatReply(text) {
    return esc(text)
      .replace(/^[-*] (.+)$/gm, '• $1')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
      .replace(/\n/g, '<br>');
  }

  document.body.insertAdjacentHTML('beforeend', `
    <button type="button" class="chat-launcher" id="chatLauncher" aria-label="Open AI Assistant" title="TrustLedger AI">
      <span class="chat-launcher-icon">✦</span>
      <span class="chat-launcher-label">AI</span>
    </button>
    <section class="chat-widget" id="chatWidget" aria-hidden="true" aria-label="TrustLedger AI Assistant">
      <header class="chat-header">
        <div class="chat-header-info">
          <div class="chat-avatar">✦</div>
          <div>
            <strong>TrustLedger AI</strong>
            <span>Ask anything · Live DB connected</span>
          </div>
        </div>
        <button type="button" class="chat-close" id="chatClose" aria-label="Close chat">✕</button>
      </header>
      <div class="chat-messages" id="chatMessages">
        <div class="chat-bubble bot">
          Hi! I'm <strong>TrustLedger AI</strong>. Ask me anything — from checking your orders and products to general questions.
        </div>
        <div class="chat-suggestions" id="chatSuggestions">
          <button type="button" class="chat-chip" data-prompt="Summarize my current orders">My orders?</button>
          <button type="button" class="chat-chip" data-prompt="What products are currently available?">Browse products</button>
          <button type="button" class="chat-chip" data-prompt="How does payment verification work?">How verification works</button>
        </div>
      </div>
      <form class="chat-input-row" id="chatForm">
        <input type="text" id="chatInput" placeholder="Ask anything..." maxlength="8000" autocomplete="off" required>
        <button type="submit" id="chatSend" aria-label="Send message">➤</button>
      </form>
    </section>
  `);

  const launcher = document.querySelector('#chatLauncher');
  const widget = document.querySelector('#chatWidget');
  const closeBtn = document.querySelector('#chatClose');
  const messagesEl = document.querySelector('#chatMessages');
  const form = document.querySelector('#chatForm');
  const input = document.querySelector('#chatInput');
  const sendBtn = document.querySelector('#chatSend');

  function toggleChat(force) {
    isOpen = typeof force === 'boolean' ? force : !isOpen;
    widget.classList.toggle('open', isOpen);
    widget.setAttribute('aria-hidden', String(!isOpen));
    launcher.classList.toggle('active', isOpen);
    if (isOpen) setTimeout(() => input.focus(), 120);
  }

  function appendBubble(role, htmlText) {
    const bubble = document.createElement('div');
    bubble.className = `chat-bubble ${role}`;
    bubble.innerHTML = htmlText;
    messagesEl.appendChild(bubble);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    return bubble;
  }

  function appendTyping() {
    const node = document.createElement('div');
    node.className = 'chat-bubble bot chat-typing';
    node.innerHTML = '<span></span><span></span><span></span>';
    messagesEl.appendChild(node);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    return node;
  }

  async function sendMessage(text) {
    const clean = text.trim();
    if (!clean || isSending) return;
    isSending = true;
    sendBtn.disabled = true;
    input.value = '';
    document.querySelector('#chatSuggestions')?.remove();

    appendBubble('user', esc(clean));
    const typing = appendTyping();

    try {
      const response = await fetch('/api/dashboard/chat', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: clean, history: chatHistory.slice(-MAX_HISTORY) })
      });
      const data = await response.json().catch(() => ({}));
      typing.remove();

      if (!response.ok) {
        appendBubble('bot error', esc(data.message || 'Could not reach AI assistant right now.'));
        return;
      }

      const reply = data.reply || 'No reply received.';
      appendBubble('bot', formatReply(reply));
      chatHistory.push({ role: 'user', text: clean });
      chatHistory.push({ role: 'model', text: reply });
      while (chatHistory.length > MAX_HISTORY) chatHistory.shift();
    } catch {
      typing.remove();
      appendBubble('bot error', 'Network error. Please check your connection and try again.');
    } finally {
      isSending = false;
      sendBtn.disabled = false;
      if (isOpen) input.focus();
    }
  }

  launcher.addEventListener('click', () => toggleChat());
  closeBtn.addEventListener('click', () => toggleChat(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen) toggleChat(false);
  });
  messagesEl.addEventListener('click', (e) => {
    const chip = e.target.closest('.chat-chip');
    if (chip) sendMessage(chip.dataset.prompt || chip.textContent);
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    sendMessage(input.value);
  });
})();