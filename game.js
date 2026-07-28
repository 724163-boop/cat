// ==================== アニメペットハウス - game.js ====================
// 猫スプライト（64x64 / 12fps）で全アニメーションをテスト

const CONFIG = {
  WORKER_URL: 'https://your-worker.your-subdomain.workers.dev', // 未使用可
  CRAZYGAMES_SDK: false,
  AD_REWARD_TOKENS: 3,
  AD_REWARD_JAILBREAK: true,
  HUNGER_DECAY: 0.5,
  MOOD_DECAY: 0.3,
  COIN_PER_FEED: 5,
  PET_MOVE_SPEED: 1.5,
  CANVAS_W: 960,
  CANVAS_H: 540,
};

// ==================== スプライトアニメーター ====================
class SpriteAnimator {
  constructor() {
    this.sheets = {};
    this.animData = {};
    this.current = {};
  }

  async loadSheet(name, pngUrl, jsonUrl) {
    try {
      const [img, meta] = await Promise.all([
        new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = pngUrl; }),
        fetch(jsonUrl).then(r => r.json()).catch(() => null)
      ]);
      this.sheets[name] = img;
      if (meta) {
        this.animData[name] = {
          frameWidth: meta.frameWidth || 64,
          frameHeight: meta.frameHeight || 64,
          fps: meta.fps || 12,          // ★ デフォルトを 12fps に
          animations: meta.animations || this._defaultAnims()
        };
      } else {
        // JSONがない場合はデフォルト（12fps）
        this.animData[name] = {
          frameWidth: 64, frameHeight: 64, fps: 12,
          animations: this._defaultAnims()
        };
      }
    } catch (e) {
      console.warn('Sprite load failed, using fallback generated sprite', e);
      // フォールバック：スプライトシートをプログラムで生成
      const canvas = document.createElement('canvas');
      const cols = 7, rows = 2; // 14コマ (0-13)
      canvas.width = 64 * cols;
      canvas.height = 64 * rows;
      const ctx = canvas.getContext('2d');
      for (let i = 0; i < 14; i++) {
        const x = (i % cols) * 64, y = Math.floor(i / cols) * 64;
        ctx.fillStyle = `hsl(${i * 25}, 70%, 60%)`;
        ctx.fillRect(x, y, 64, 64);
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 28px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(i, x + 32, y + 32);
      }
      const img = new Image();
      img.src = canvas.toDataURL();
      this.sheets[name] = img;
      this.animData[name] = {
        frameWidth: 64, frameHeight: 64, fps: 12,
        animations: this._defaultAnims()
      };
    }
  }

  _defaultAnims() {
    return {
      idle:  [0, 1, 2, 1],
      walk:  [3, 4, 5, 4],
      eat:   [6, 7, 8, 7, 6],
      happy: [9, 10, 11, 10],
      sleep: [12, 13, 12, 13]
    };
  }

  setAnimation(petId, sheetName, animName) {
    if (!this.current[petId]) this.current[petId] = {};
    const cur = this.current[petId];
    if (cur.sheet !== sheetName || cur.anim !== animName) {
      cur.sheet = sheetName;
      cur.anim = animName;
      cur.frame = 0;
      cur.timer = 0;
    }
  }

  update(dt) {
    for (const id in this.current) {
      const cur = this.current[id];
      const data = this.animData[cur.sheet];
      if (!data) continue;
      cur.timer += dt;
      const frameDuration = 1 / data.fps;
      const frames = data.animations[cur.anim] || data.animations.idle;
      while (cur.timer >= frameDuration) {
        cur.timer -= frameDuration;
        cur.frame = (cur.frame + 1) % frames.length;
      }
    }
  }

  draw(ctx, petId, x, y, scale = 1, flip = false) {
    const cur = this.current[petId];
    if (!cur) return;
    const sheet = this.sheets[cur.sheet];
    const data = this.animData[cur.sheet];
    if (!sheet || !data) return;
    const frames = data.animations[cur.anim] || data.animations.idle;
    const frameIndex = frames[cur.frame % frames.length];
    const cols = Math.floor(sheet.width / data.frameWidth);
    const sx = (frameIndex % cols) * data.frameWidth;
    const sy = Math.floor(frameIndex / cols) * data.frameHeight;
    const w = data.frameWidth * scale;
    const h = data.frameHeight * scale;
    ctx.save();
    if (flip) {
      ctx.translate(x + w/2, y + h/2);
      ctx.scale(-1, 1);
      ctx.drawImage(sheet, sx, sy, data.frameWidth, data.frameHeight, -w/2, -h/2, w, h);
    } else {
      ctx.drawImage(sheet, sx, sy, data.frameWidth, data.frameHeight, x - w/2, y - h/2, w, h);
    }
    ctx.restore();
  }
}

// ==================== ゲーム本体 ====================
class PetGame {
  constructor() {
    this.canvas = document.getElementById('gameCanvas');
    this.ctx = this.canvas.getContext('2d');
    this.resize();
    window.addEventListener('resize', () => this.resize());

    this.animator = new SpriteAnimator();
    this.lastTime = 0;
    this.pets = [];
    this.activePetId = null;
    this.data = this.loadData();
    this.conversationCache = this.data.conversationCache || {};
    this.chatHistory = [];
    this.flags = this.data.flags || { freeTalkTokens: 0, jailbreak: false };

    // 全ペットを猫（neko_mimi）のシートで統一
    this.petDefs = {
      'neko_mimi':  { name: '猫耳娘ネル', price: 0,  sheet: 'neko_mimi_sheet', desc: '元気いっぱいの猫耳少女' },
      'kitsune':    { name: '狐娘コン',   price: 100, sheet: 'neko_mimi_sheet', desc: 'しっぽがふわふわの狐娘' },
      'usagi':      { name: '兎娘ミミ',   price: 200, sheet: 'neko_mimi_sheet', desc: 'お淑やかなうさぎ娘' },
      'dragon':     { name: '幼龍リュウ', price: 500, sheet: 'neko_mimi_sheet', desc: 'まだ小さいけど強い龍' },
      'ghost':      { name: '幽霊ちゃん', price: 300, sheet: 'neko_mimi_sheet', desc: 'ふわふわ浮かぶお化け' },
    };

    this.houseBg = null;
    this.init();
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    this.canvas.width = rect.width;
    this.canvas.height = rect.height;
    this.scaleX = this.canvas.width / CONFIG.CANVAS_W;
    this.scaleY = this.canvas.height / CONFIG.CANVAS_H;
  }

  async init() {
    await this.loadAssets();
    this.spawnPets();
    this.updateUI();
    this.startLoop();
    this.setupInput();
    if (CONFIG.CRAZYGAMES_SDK && window.CrazyGames) {
      try { await window.CrazyGames.SDK.init(); } catch(e) { console.log('CG SDK init failed', e); }
    }
  }

  async loadAssets() {
    // 背景（なければ単色で代用）
    this.houseBg = await new Promise((res) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => res(null);
      i.src = 'assets/bg_house.png';
    });

    // 猫スプライトシート（画像＋JSON）
    await this.animator.loadSheet('neko_mimi_sheet', 'assets/neko_mimi_sheet.png', 'assets/neko_mimi_sheet.json');
  }

  spawnPets() {
    const owned = this.data.ownedPets || ['neko_mimi'];
    this.pets = owned.map((id, idx) => ({
      id,
      def: this.petDefs[id],
      x: 200 + idx * 150,
      y: 350,
      vx: (Math.random() - 0.5) * CONFIG.PET_MOVE_SPEED,
      vy: 0,
      state: 'idle',
      stateTimer: 0,
      targetX: null,
      scale: 1.2,
      flip: false,
      hunger: this.data.petStatus[id]?.hunger ?? 100,
      mood: this.data.petStatus[id]?.mood ?? 100,
    }));
    if (this.pets.length > 0) this.activePetId = this.pets[0].id;
  }

  startLoop() {
    const loop = (ts) => {
      const dt = Math.min((ts - this.lastTime) / 1000, 0.1);
      this.lastTime = ts;
      this.update(dt);
      this.draw();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  update(dt) {
    this.animator.update(dt);
    this.pets.forEach(p => {
      p.hunger = Math.max(0, p.hunger - CONFIG.HUNGER_DECAY * dt);
      p.mood = Math.max(0, p.mood - CONFIG.MOOD_DECAY * dt);
      if (p.hunger < 30 || p.mood < 30) p.state = 'sleep';
    });

    this.pets.forEach(p => {
      if (p.state === 'sleep') {
        p.stateTimer -= dt;
        if (p.stateTimer <= 0 && p.hunger > 30 && p.mood > 30) p.state = 'idle';
        return;
      }
      p.stateTimer -= dt;
      if (p.stateTimer <= 0) {
        const r = Math.random();
        if (r < 0.4) { p.state = 'idle'; p.stateTimer = 1 + Math.random() * 2; p.vx = 0; }
        else if (r < 0.8) { p.state = 'walk'; p.stateTimer = 2 + Math.random() * 3; p.targetX = 100 + Math.random() * 760; }
        else { p.state = 'happy'; p.stateTimer = 1.5; p.vx = 0; }
      }
      if (p.state === 'walk' && p.targetX !== null) {
        const dx = p.targetX - p.x;
        if (Math.abs(dx) < 5) { p.state = 'idle'; p.targetX = null; p.vx = 0; }
        else { p.vx = Math.sign(dx) * CONFIG.PET_MOVE_SPEED; p.flip = p.vx < 0; }
      }
      p.x += p.vx;
      p.x = Math.max(80, Math.min(CONFIG.CANVAS_W - 80, p.x));
      let animName = p.state === 'walk' ? 'walk' : p.state === 'eat' ? 'eat' : p.state === 'happy' ? 'happy' : p.state === 'sleep' ? 'sleep' : 'idle';
      this.animator.setAnimation(p.id, p.def.sheet, animName);
    });

    this.saveTimer = (this.saveTimer || 0) + dt;
    if (this.saveTimer > 10) { this.saveData(); this.saveTimer = 0; }
  }

  draw() {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    ctx.scale(this.scaleX, this.scaleY);

    if (this.houseBg) {
      ctx.drawImage(this.houseBg, 0, 0, CONFIG.CANVAS_W, CONFIG.CANVAS_H);
    } else {
      ctx.fillStyle = '#2d1b4e';
      ctx.fillRect(0, 0, CONFIG.CANVAS_W, CONFIG.CANVAS_H);
      ctx.fillStyle = '#4a3b2a';
      ctx.fillRect(0, 400, CONFIG.CANVAS_W, 140);
      ctx.fillStyle = '#1a1a3e';
      ctx.fillRect(100, 80, 200, 150);
      ctx.fillRect(660, 80, 200, 150);
      ctx.fillStyle = '#ffd700';
      ctx.beginPath();
      ctx.arc(780, 120, 30, 0, Math.PI*2);
      ctx.fill();
    }

    this.pets.forEach(p => {
      this.animator.draw(ctx, p.id, p.x, p.y, p.scale, p.flip);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.shadowColor = 'rgba(0,0,0,0.8)';
      ctx.shadowBlur = 4;
      ctx.fillText(p.def.name, p.x, p.y - 40);
      ctx.shadowBlur = 0;
      if (p.hunger < 50) {
        ctx.fillStyle = 'rgba(255,0,0,0.6)';
        ctx.fillRect(p.x - 20, p.y - 55, 40 * (p.hunger/100), 4);
        ctx.strokeStyle = '#fff';
        ctx.strokeRect(p.x - 20, p.y - 55, 40, 4);
      }
    });
    ctx.restore();
  }

  setupInput() {
    this.canvas.addEventListener('pointerdown', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const x = (e.clientX - rect.left) / this.scaleX;
      const y = (e.clientY - rect.top) / this.scaleY;
      let tapped = false;
      this.pets.forEach(p => {
        const dx = x - p.x, dy = y - p.y;
        if (Math.sqrt(dx*dx + dy*dy) < 50) {
          this.activePetId = p.id;
          this.feedPet();
          tapped = true;
        }
      });
      if (!tapped && y > 350) this.showFeedEffect(x, y);
    });
  }

  showFeedEffect(x, y) {
    const pet = this.pets.find(p => p.id === this.activePetId);
    if (!pet) return;
    pet.targetX = x;
    pet.state = 'walk';
    pet.stateTimer = 3;
  }

  feedPet() {
    const pet = this.pets.find(p => p.id === this.activePetId);
    if (!pet) return;
    pet.hunger = Math.min(100, pet.hunger + 30);
    pet.mood = Math.min(100, pet.mood + 10);
    pet.state = 'eat';
    pet.stateTimer = 2;
    this.data.coins = (this.data.coins || 0) + CONFIG.COIN_PER_FEED;
    this.showNotification(`${pet.def.name}に餌をあげた！ +🪙${CONFIG.COIN_PER_FEED}`);
    this.saveData();
    this.updateUI();
  }

  // ---------- 会話 ----------
  openTalkMenu() {
    this.closeModals();
    document.getElementById('talkModal').classList.add('active');
    this.renderTalkChoices();
  }

  renderTalkChoices() {
    const area = document.getElementById('choiceArea');
    const choices = [
      { id: 'greet', text: '「おはよう！」', reply: 'おはよう！今日も元気いっぱいだよ！' },
      { id: 'hungry', text: '「お腹空いた？」', reply: 'うん…ちょっと空いたかも。餌ちょうだい？' },
      { id: 'play', text: '「一緒に遊ぼう！」', reply: 'やったー！何して遊ぶ？かくれんぼ？' },
      { id: 'like', text: '「好きなものは？」', reply: 'やっぱりご飯と、あなたと一緒にいる時間かな♪' },
      { id: 'story', text: '「昔話をして」', reply: '昔々、あるところに小さな猫耳の少女がいました…' },
    ];
    area.innerHTML = choices.map(c =>
      `<button class="choice-btn" onclick="game.talkChoice('${c.id}', '${c.reply.replace(/'/g, "\\'")}')">${c.text}</button>`
    ).join('');
  }

  talkChoice(id, reply) {
    const pet = this.pets.find(p => p.id === this.activePetId);
    this.addChatLog('user', id);
    this.addChatLog('pet', reply);
    if (pet) pet.mood = Math.min(100, pet.mood + 5);
    this.saveData();
    this.updateUI();
  }

  async sendFreeChat() {
    const input = document.getElementById('freeChatInput');
    const text = input.value.trim();
    if (!text) return;
    if (this.flags.freeTalkTokens <= 0) {
      this.showNotification('自由対話トークンがありません。広告を見て取得してください。');
      return;
    }
    this.flags.freeTalkTokens--;
    this.saveData();
    this.addChatLog('user', text);
    input.value = '';
    const pet = this.pets.find(p => p.id === this.activePetId);
    const petName = pet ? pet.def.name : 'ペット';
    try {
      this.addChatLog('pet', '…（考え中）');
      const response = await fetch(CONFIG.WORKER_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          petName, petType: pet ? pet.id : 'neko_mimi',
          jailbreak: this.flags.jailbreak,
          history: this.chatHistory.slice(-6)
        })
      });
      const data = await response.json();
      const log = document.getElementById('chatLog');
      const msgs = log.querySelectorAll('.chat-msg.pet');
      if (msgs.length > 0) msgs[msgs.length-1].remove();
      this.addChatLog('pet', data.reply || 'うーん、何て言えばいいかな…');
    } catch (e) {
      console.error(e);
      this.addChatLog('pet', '（通信エラー…もう一度試してね）');
    }
  }

  addChatLog(sender, text) {
    const log = document.getElementById('chatLog');
    const div = document.createElement('div');
    div.className = `chat-msg ${sender}`;
    div.textContent = (sender === 'user' ? 'あなた: ' : 'ペット: ') + text;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
    this.chatHistory.push({ sender, text });
    if (this.chatHistory.length > 20) this.chatHistory.shift();
  }

  // ---------- ペット一覧 ----------
  openPetList() {
    this.closeModals();
    document.getElementById('petModal').classList.add('active');
    const area = document.getElementById('petListArea');
    const owned = this.data.ownedPets || [];
    area.innerHTML = owned.map(id => {
      const def = this.petDefs[id];
      const isActive = this.activePetId === id;
      return `<div class="pet-card ${isActive ? 'selected' : ''}" onclick="game.selectPet('${id}')">
        <div class="pet-thumb">${this.getPetEmoji(id)}</div>
        <div class="pet-name">${def.name}</div>
      </div>`;
    }).join('');
  }

  selectPet(id) {
    this.activePetId = id;
    this.showNotification(`${this.petDefs[id].name}を選択しました！`);
    this.closeModals();
    this.updateUI();
  }

  getPetEmoji(id) {
    const map = { neko_mimi: '🐱', kitsune: '🦊', usagi: '🐰', dragon: '🐉', ghost: '👻' };
    return map[id] || '🐾';
  }

  // ---------- ショップ ----------
  openShop() {
    this.closeModals();
    document.getElementById('shopModal').classList.add('active');
    const area = document.getElementById('shopArea');
    const owned = this.data.ownedPets || [];
    area.innerHTML = Object.entries(this.petDefs).map(([id, def]) => {
      const isOwned = owned.includes(id);
      return `<div class="pet-card ${isOwned ? 'locked' : ''}">
        <div class="pet-thumb">${this.getPetEmoji(id)}</div>
        <div class="pet-name">${def.name}</div>
        <div class="pet-price">${isOwned ? '所持済み' : '🪙' + def.price}</div>
        ${!isOwned ? `<button class="btn btn-shop" style="margin-top:6px;padding:6px 12px;font-size:12px;" onclick="game.buyPet('${id}')">購入</button>` : ''}
      </div>`;
    }).join('');
  }

  buyPet(id) {
    const def = this.petDefs[id];
    if ((this.data.coins || 0) < def.price) {
      this.showNotification('コインが足りません！');
      return;
    }
    this.data.coins -= def.price;
    this.data.ownedPets = [...(this.data.ownedPets || []), id];
    this.saveData();
    this.showNotification(`${def.name}を購入しました！`);
    this.spawnPets();
    this.openShop();
    this.updateUI();
  }

  // ---------- 広告 ----------
  watchAd() {
    this.closeModals();
    document.getElementById('adModal').classList.add('active');
  }

  confirmWatchAd() {
    const timerEl = document.getElementById('adTimer');
    timerEl.style.display = 'block';
    let sec = 15;
    timerEl.textContent = sec;
    const countdown = setInterval(() => {
      sec--;
      timerEl.textContent = sec;
      if (sec <= 0) { clearInterval(countdown); this.onAdComplete(); }
    }, 1000);
    if (CONFIG.CRAZYGAMES_SDK && window.CrazyGames?.SDK) {
      window.CrazyGames.SDK.ad.requestAd('rewarded', {
        adStarted: () => {},
        adFinished: () => { clearInterval(countdown); this.onAdComplete(); },
        adError: () => { clearInterval(countdown); this.showNotification('広告エラー'); }
      });
    }
  }

  onAdComplete() {
    this.flags.freeTalkTokens = (this.flags.freeTalkTokens || 0) + CONFIG.AD_REWARD_TOKENS;
    this.flags.jailbreak = CONFIG.AD_REWARD_JAILBREAK;
    this.saveData();
    this.closeModals();
    this.showNotification(`広告視聴完了！ トークン+${CONFIG.AD_REWARD_TOKENS} / 脱獄モード解放！`);
    document.getElementById('adTimer').style.display = 'none';
    this.updateUI();
  }

  // ---------- データ管理 ----------
  loadData() {
    try {
      const raw = localStorage.getItem('petGameData');
      if (raw) return JSON.parse(raw);
    } catch (e) { console.error(e); }
    return { coins: 0, ownedPets: ['neko_mimi'], petStatus: { neko_mimi: { hunger: 100, mood: 100 } }, conversationCache: {}, flags: { freeTalkTokens: 0, jailbreak: false } };
  }

  saveData() {
    const status = {};
    this.pets.forEach(p => { status[p.id] = { hunger: p.hunger, mood: p.mood }; });
    this.data.petStatus = status;
    this.data.flags = this.flags;
    this.data.conversationCache = this.conversationCache;
    localStorage.setItem('petGameData', JSON.stringify(this.data));
    if (CONFIG.CRAZYGAMES_SDK && window.CrazyGames?.SDK) {
      try { window.CrazyGames.SDK.data.save(JSON.stringify(this.data)); } catch(e) {}
    }
  }

  updateUI() {
    document.getElementById('coinDisplay').textContent = this.data.coins || 0;
    document.getElementById('tokenDisplay').textContent = this.flags.freeTalkTokens || 0;
    const pet = this.pets.find(p => p.id === this.activePetId);
    if (pet) {
      document.getElementById('hungerDisplay').textContent = Math.floor(pet.hunger);
      document.getElementById('moodDisplay').textContent = Math.floor(pet.mood);
    }
  }

  showNotification(msg) {
    const el = document.getElementById('notification');
    el.textContent = msg;
    el.classList.add('show');
    setTimeout(() => el.classList.remove('show'), 2500);
  }

  closeModals() {
    document.querySelectorAll('.modal').forEach(m => m.classList.remove('active'));
  }
}

// ゲーム起動
const game = new PetGame();
