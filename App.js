import { StatusBar } from 'expo-status-bar';
import { useMemo, useState, useEffect } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar as NativeStatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
  FlatList,
  ActivityIndicator,
} from 'react-native';
import { SQLiteProvider, useSQLiteContext } from 'expo-sqlite';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import * as ImagePicker from 'expo-image-picker';
import * as WebBrowser from 'expo-web-browser';
import * as Google from 'expo-auth-session/providers/google';

const palette = {
  ink: '#172B27', muted: '#7D8B85', paper: '#F5F7F2', white: '#FFFFFF',
  green: '#176B52', lime: '#D9F28B', line: '#E8ECE5', red: '#D65C53',
  softGreen: '#E7F2E9', softRed: '#FBEDEA', navy: '#233D36',
};

function sanitize(v) {
  return String(v ?? '').trim().replace(/[<>]/g, '').slice(0, 500);
}

function hashPassword(pass) {
  return Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    pass + 'economiza_salt_v2',
    { encoding: Crypto.CryptoEncoding.HEX }
  );
}

async function saveSession(userId) {
  if (Platform.OS === 'web') {
    localStorage.setItem('session_user', String(userId));
  } else {
    await SecureStore.setItemAsync('session_user', String(userId));
  }
}

async function getSession() {
  if (Platform.OS === 'web') {
    return localStorage.getItem('session_user');
  }
  return SecureStore.getItemAsync('session_user');
}

async function clearSession() {
  if (Platform.OS === 'web') {
    localStorage.removeItem('session_user');
  } else {
    await SecureStore.deleteItemAsync('session_user');
  }
}

WebBrowser.maybeCompleteAuthSession();

function AppInner() {
  const db = useSQLiteContext();
  const [screen, setScreen] = useState('login');
  const [authMode, setAuthMode] = useState('login');
  const [user, setUser] = useState(null);
  const [authRequest, authResponse, promptGoogleAuth] = Google.useAuthRequest({
    webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
    androidClientId: process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID,
    iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
    redirectUri: Platform.OS === 'android' && process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID
      ? `com.googleusercontent.apps.${process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID.split('.')[0]}:/oauth2redirect/google`
      : undefined,
  });
  const [toast, setToast] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPass, setRegPass] = useState('');
  const [items, setItems] = useState([]);
  const [categories, setCategories] = useState(['Alimentação','Transporte','Moradia','Assinaturas','Outros']);
  const [newCat, setNewCat] = useState('');
  const [modal, setModal] = useState(false);
  const [scanModal, setScanModal] = useState(false);
  const [scannedItems, setScannedItems] = useState([]);
  const [scanning, setScanning] = useState(false);
  const [kind, setKind] = useState('Despesa');
  const [title, setTitle] = useState('');
  const [value, setValue] = useState('');
  const [category, setCategory] = useState('Alimentação');
  const [period, setPeriod] = useState('Este mês');
  const [tab, setTab] = useState('Início');

  const total = useMemo(() => items.reduce((s,i)=>s+i.amount,0), [items]);
  const expenses = items.filter(i=>i.amount<0).reduce((s,i)=>s+Math.abs(i.amount),0);
  const monthLabel = new Date().toLocaleDateString('pt-BR',{month:'long'});

  useEffect(() => {
    if (authResponse?.type !== 'success') return;
    (async () => {
      try {
        const accessToken = authResponse.authentication?.accessToken;
        let profile;
        if (accessToken) {
          const response = await fetch('https://www.googleapis.com/userinfo/v2/me', {
            headers: { Authorization: `Bearer ${accessToken}` },
          });
          if (!response.ok) throw new Error(`Google userinfo failed: ${response.status}`);
          profile = await response.json();
        } else {
          const idToken = authResponse.params?.id_token;
          if (!idToken) throw new Error('Google returned no access or ID token');
          const response = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
          if (!response.ok) throw new Error(`Google token validation failed: ${response.status}`);
          profile = await response.json();
        }
        const email = sanitize(profile.email);
        const name = sanitize(profile.name || profile.given_name || email.split('@')[0]);
        if (!email || profile.email_verified === 'false') {
          setToast('Google não retornou um e-mail verificado.');
          return;
        }
        let u = await db.getFirstAsync('SELECT id, name, email FROM users WHERE email=?', [email]);
        if (!u) {
          const fakeHash = await hashPassword(`google_oauth_${profile.sub || profile.id || email}`);
          await db.runAsync('INSERT INTO users (name,email,pass_hash) VALUES (?,?,?)', [name, email, fakeHash]);
          u = await db.getFirstAsync('SELECT id, name, email FROM users WHERE email=?', [email]);
        }
        if (!u) throw new Error('Could not create or load local user');
        await saveSession(u.id);
        setUser(u);
        setScreen('app');
        await refresh(u.id);
        setToast(`Bem-vindo, ${u.name}!`);
        setTimeout(() => setToast(''), 2500);
      } catch (error) {
        console.error('Google sign-in failed:', error);
        setToast('Falha no login Google. Confira OAuth e conexão, depois tente novamente.');
      }
    })();
  }, [authResponse, db]);

  useEffect(() => {
    getSession().then(async (id) => {
      if (!id) return;
      const u = await db.getFirstAsync('SELECT id, name, email FROM users WHERE id=?', [id]);
      if (u) {
        setUser(u);
        setScreen('app');
        refresh(u.id);
      }
    });
  }, [db]);

  const selectedTransactions = items.filter(item => {
    if (period === 'Tudo') return true;
    const now = new Date();
    const date = new Date(`${item.date}T00:00:00`);
    if (Number.isNaN(date.getTime())) return false;
    const monthOffset = period === 'Mês passado' ? -1 : 0;
    return date.getFullYear() === new Date(now.getFullYear(), now.getMonth() + monthOffset, 1).getFullYear()
      && date.getMonth() === new Date(now.getFullYear(), now.getMonth() + monthOffset, 1).getMonth();
  });

  const periodExpenses = selectedTransactions
    .filter(item => item.amount < 0)
    .reduce((sum, item) => sum + Math.abs(item.amount), 0);

  const categoryTotals = categories.map((name,index)=>({
    name,
    amount: items.filter(i=>i.category===name&&i.amount<0).reduce((sum,i)=>sum+Math.abs(i.amount),0),
    color: ['#C58A00','#3474E8','#E7A51A','#D94368','#A8C85B'][index%5],
    icon: ['◈','♧','✳','◉','▤'][index%5],
  })).filter(c=>c.amount>0).sort((a,b)=>b.amount-a.amount).slice(0,5);

  const monthlyExpense = items
    .filter(i=>i.amount<0&&i.date?.slice(0,7)===new Date().toISOString().slice(0,7))
    .reduce((sum,i)=>sum+Math.abs(i.amount),0);

  async function refresh(userId = user?.id) {
    if (!userId) return;
    const rows = await db.getAllAsync('SELECT * FROM transactions WHERE user_id=? ORDER BY id DESC', [userId]);
    setItems(rows.map(r=>({
      id:String(r.id),
      title:r.title,
      category:r.category,
      date:r.date,
      amount:r.amount,
      icon:r.title[0],
      color:'#E7F2E9'
    })));
    const cats = await db.getAllAsync('SELECT name FROM categories WHERE user_id=? OR user_id=0', [userId]);
    setCategories(cats.map(c=>c.name));
  }

  async function handleRegister() {
    const name = sanitize(regName), email = sanitize(regEmail), pass = regPass;
    if (!name || !email || pass.length < 6) {
      setToast('Preencha nome, email válido e senha (mín. 6).');
      return;
    }
    try {
      const hash = await hashPassword(pass);
      await db.runAsync('INSERT INTO users (name,email,pass_hash) VALUES (?,?,?)', [name,email,hash]);
      const u = await db.getFirstAsync('SELECT * FROM users WHERE email=?', [email]);
      await saveSession(u.id);
      setUser(u);
      setScreen('app');
      setToast('Conta criada.');
      setTimeout(() => setToast(''), 2500);
    } catch (e) {
      setToast('Email já cadastrado.');
    }
  }

  const [loginAttempts, setLoginAttempts] = useState(0);
  const [loginLockedUntil, setLoginLockedUntil] = useState(0);

  async function handleLogin() {
    if (Date.now() < loginLockedUntil) {
      const secs = Math.ceil((loginLockedUntil - Date.now()) / 1000);
      setToast(`Muitas tentativas. Aguarde ${secs}s.`);
      return;
    }
    const email = sanitize(loginEmail), pass = loginPass;
    if (!email || !pass) {
      setToast('Informe email e senha.');
      return;
    }
    const u = await db.getFirstAsync('SELECT * FROM users WHERE email=?', [email]);
    if (!u) {
      setToast('Usuário não encontrado.');
      return;
    }
    const hash = await hashPassword(pass);
    if (hash !== u.pass_hash) {
      const attempts = loginAttempts + 1;
      setLoginAttempts(attempts);
      if (attempts >= 5) {
        setLoginLockedUntil(Date.now() + 60000);
        setLoginAttempts(0);
        setToast('Muitas tentativas. Conta bloqueada por 1 minuto.');
      } else {
        setToast(`Senha incorreta. Tentativas: ${attempts}/5.`);
      }
      return;
    }
    setLoginAttempts(0);
    await saveSession(u.id);
    setUser(u);
    setScreen('app');
    await refresh(u.id);
  }

  function guessCategory(description) {
    const text = description.toLocaleLowerCase('pt-BR');
    const rules = [
      { category: 'Alimentação', words: ['arroz','feijão','leite','pão','carne','frango','açúcar','café','mercado','queijo','ovo','macarrão','hortifruti'] },
      { category: 'Transporte', words: ['gasolina','etanol','diesel','combustível','posto','estacionamento','pedágio'] },
      { category: 'Moradia', words: ['aluguel','energia','água','luz','gás','condomínio','internet'] },
      { category: 'Assinaturas', words: ['assinatura','streaming','mensalidade'] },
    ];
    const match = rules.find(rule => categories.includes(rule.category) && rule.words.some(word => text.includes(word)));
    return match?.category || categories.find(c => c.toLocaleLowerCase('pt-BR') === 'outros') || categories[0];
  }

  function parseReceipt(text) {
    const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const moneyPattern = /(?:R\$\s*)?(-?\d{1,3}(?:[. ]\d{3})*(?:,\d{2})|-?\d+,\d{2}|-?\d+\.\d{2})\s*$/;
    return lines.map(line => {
      const match = line.match(moneyPattern);
      if (!match) return null;
      const title = line.slice(0, match.index).replace(/[|:*#-]+$/g, '').trim();
      const amount = Number(match[1].replace(/[. ](?=\d{3}(?:,|$))/g, '').replace(',', '.'));
      if (title.length < 2 || !Number.isFinite(amount) || amount <= 0 || /^(total|subtotal|troco|pagamento|dinheiro|crédito|credito|débito|debito)/i.test(title)) return null;
      return { id: `${Date.now()}-${Math.random()}`, title, amount, category: guessCategory(title), selected: true };
    }).filter(Boolean);
  }

  async function handleScan() {
    if (Platform.OS === 'web') {
      setToast('O scanner de câmera OCR funciona apenas no celular Android/iOS.');
      return;
    }
    if (!user?.id) {
      setToast('Entre na conta antes de escanear a nota.');
      return;
    }
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        setToast('Permissão de câmera negada.');
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        quality: 1,
        allowsEditing: true,
      });
      if (result.canceled || !result.assets?.[0]?.uri) return;

      setScanning(true);
      const MlKitOcr = require('react-native-mlkit-ocr').default;
      const blocks = await MlKitOcr.detectFromUri(result.assets[0].uri);
      const text = blocks.map(block => block.text).join('\n');
      const detected = parseReceipt(text);
      setScannedItems(detected);
      setScanModal(true);
      if (!detected.length) setToast('Não encontrei itens com preço. Confira a foto e tente novamente.');
    } catch (error) {
      console.error('Falha no scanner OCR:', error);
      setToast('Falha ao ler a nota. Confira a instalação do OCR e tente novamente.');
    } finally {
      setScanning(false);
    }
  }

  async function saveScannedItems() {
    const selected = scannedItems.filter(item => item.selected);
    if (!selected.length) {
      setToast('Selecione ao menos um item.');
      return;
    }
    try {
      for (const item of selected) {
        await db.runAsync(
          'INSERT INTO transactions (user_id,title,category,date,amount) VALUES (?,?,?,?,?)',
          [user.id, sanitize(item.title), sanitize(item.category), new Date().toISOString().slice(0,10), -item.amount]
        );
      }
      await refresh();
      setScanModal(false);
      setScannedItems([]);
      setToast(`${selected.length} itens adicionados.`);
      setTimeout(() => setToast(''), 2500);
    } catch (error) {
      setToast('Erro ao salvar itens da nota.');
    }
  }

  function addItem() {
    const amount = Number(value.replace(',', '.'));
    if (!title.trim() || !Number.isFinite(amount) || amount <= 0) {
      setToast('Preencha descrição e valor válido.');
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    db.runAsync(
      'INSERT INTO transactions (user_id,title,category,date,amount) VALUES (?,?,?,?,?)',
      [user.id, sanitize(title), sanitize(category), today, kind==='Despesa'?-amount:amount]
    ).then(()=>refresh());
    setTitle('');
    setValue('');
    setModal(false);
    setToast('Lançamento adicionado.');
    setTimeout(()=>setToast(''),2200);
  }

  function addCategory() {
    const c = sanitize(newCat);
    if (!c) return;
    db.runAsync('INSERT OR IGNORE INTO categories (user_id,name) VALUES (?,?)', [user.id,c]).then(()=>refresh());
    setNewCat('');
  }

  const currency = (v) => (v<0?'- ':'')+Math.abs(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  const topPad = Platform.OS === 'android' ? Math.max(NativeStatusBar.currentHeight || 0, 36) + 12 : 16;
  const bottomPad = Platform.OS === 'android' ? 54 : 8;

  if (screen === 'login') {
    const loginContent = (
      <SafeAreaView style={styles.safe}>
        <NativeStatusBar barStyle="dark-content" />
        <StatusBar style="dark" />
        <View style={styles.screen}>
          <ScrollView contentContainerStyle={[styles.content, { paddingTop: topPad, paddingBottom: 40 + bottomPad }]}>
            <View>
              <Text style={styles.eyebrow}>ECONOMIZA</Text>
              <Text style={styles.pageTitle}>{authMode === 'login' ? 'Bem-vindo de volta' : 'Criar sua conta'}</Text>
            </View>

            <View style={styles.kindSwitch}>
              <Pressable onPress={() => setAuthMode('login')} style={[styles.kindOption, authMode === 'login' && styles.kindActive]}>
                <Text style={[styles.kindText, authMode === 'login' && styles.kindTextActive]}>Entrar</Text>
              </Pressable>
              <Pressable onPress={() => setAuthMode('register')} style={[styles.kindOption, authMode === 'register' && styles.kindActive]}>
                <Text style={[styles.kindText, authMode === 'register' && styles.kindTextActive]}>Criar conta</Text>
              </Pressable>
            </View>

            {authMode === 'login' ? (
              <>
                <Text style={styles.inputLabel}>E-MAIL</Text>
                <TextInput value={loginEmail} onChangeText={setLoginEmail} autoCapitalize="none" keyboardType="email-address" placeholder="seu@email.com" style={styles.input} />
                <Text style={styles.inputLabel}>SENHA</Text>
                <TextInput value={loginPass} onChangeText={setLoginPass} secureTextEntry placeholder="••••••" style={styles.input} />
                <Pressable style={styles.saveButton} onPress={handleLogin}><Text style={styles.saveText}>Entrar</Text></Pressable>
                <Pressable style={[styles.saveButton, { backgroundColor: palette.navy }]} onPress={() => promptGoogleAuth()} disabled={!authRequest}>
                  <Text style={styles.saveText}>Entrar com Google</Text>
                </Pressable>
              </>
            ) : (
              <>
                <Text style={styles.inputLabel}>NOME</Text>
                <TextInput value={regName} onChangeText={setRegName} placeholder="Seu nome" style={styles.input} />
                <Text style={styles.inputLabel}>E-MAIL</Text>
                <TextInput value={regEmail} onChangeText={setRegEmail} autoCapitalize="none" keyboardType="email-address" placeholder="seu@email.com" style={styles.input} />
                <Text style={styles.inputLabel}>SENHA (MÍN. 6 CARACTERES)</Text>
                <TextInput value={regPass} onChangeText={setRegPass} secureTextEntry placeholder="••••••" style={styles.input} />
                <Pressable style={styles.saveButton} onPress={handleRegister}><Text style={styles.saveText}>Criar conta</Text></Pressable>
              </>
            )}
          </ScrollView>
          {!!toast && <View style={[styles.toast, { bottom: 24 + bottomPad }]}><Text style={styles.toastText}>{toast}</Text></View>}
        </View>
      </SafeAreaView>
    );
    if (Platform.OS === 'web') {
      return (
        <View style={styles.webStage}>
          <View style={styles.phoneFrame}>{loginContent}</View>
        </View>
      );
    }
    return loginContent;
  }

  const content = (
    <SafeAreaView style={styles.safe}>
      <NativeStatusBar barStyle="dark-content" />
      <StatusBar style="dark" />
      <View style={styles.screen}>
        <ScrollView contentContainerStyle={[styles.content, { paddingTop: topPad, paddingBottom: 120 + bottomPad }]}>
          <View style={styles.topline}>
            <View style={{ flex: 1, paddingRight: 10 }}>
              <Text style={styles.eyebrow}>ECONOMIZA</Text>
              <Text style={styles.greeting} numberOfLines={1}>Olá, {user?.name}</Text>
            </View>
            <View style={styles.avatar}><Text style={styles.avatarText}>{(user?.name?.[0] || 'A').toUpperCase()}</Text></View>
          </View>
          {tab==='Início' ? <>
            <View style={styles.monthCard}>
              <View style={styles.monthTop}>
                <Text style={styles.monthLabel}>Gasto {period}</Text>
                <View style={styles.periodPill}>
                  {['Este mês','Mês passado','Tudo'].map(label=>(
                    <Pressable key={label} onPress={()=>setPeriod(label)}>
                      <Text style={period===label?styles.periodActive:styles.periodInactive}>{label}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
              <Text style={styles.monthAmount}>{currency(periodExpenses)}</Text>
              <Text style={styles.monthNote}>↗ {items.length ? `${items.length} lançamentos registrados` : `Sem lançamentos em ${monthLabel}`}</Text>
            </View>
            <View style={styles.sectionHead}>
              <View><Text style={styles.sectionTitle}>Por categoria</Text><Text style={styles.categorySubtitle}>{period}</Text></View>
              <Pressable onPress={()=>setTab('Categorias')}><Text style={styles.link}>Ver todas ›</Text></Pressable>
            </View>
            <View style={styles.categoryCard}>
              {categoryTotals.filter(c => selectedTransactions.some(item => item.category === c.name && item.amount < 0)).length
                ? categoryTotals.filter(c => selectedTransactions.some(item => item.category === c.name && item.amount < 0)).map(c=>{
                  const amount = selectedTransactions.filter(item => item.category === c.name && item.amount < 0).reduce((sum, item) => sum + Math.abs(item.amount), 0);
                  return (
                    <View key={c.name} style={styles.categoryRow}>
                      <View style={[styles.categoryIcon,{backgroundColor:`${c.color}18`}]}><Text style={{color:c.color,fontSize:16,fontWeight:'800'}}>{c.icon}</Text></View>
                      <View style={styles.categoryDetails}>
                        <View style={styles.categoryLine}>
                          <Text style={styles.categoryName}>{c.name}</Text>
                          <Text style={styles.categoryValue}>{Math.round(amount/(periodExpenses||1)*100)}%  {currency(-amount)}</Text>
                        </View>
                        <View style={styles.progressTrack}><View style={[styles.progressFill,{backgroundColor:c.color,width:`${Math.max(8,amount/(periodExpenses||1)*100)}%`}]}/></View>
                      </View>
                    </View>
                  );
                })
                : <Text style={styles.emptyCategories}>Seus gastos por categoria aparecerão aqui.</Text>}
            </View>
            <View style={styles.sectionHead}><Text style={styles.sectionTitle}>Movimentações recentes</Text><Pressable onPress={()=>setTab('Movimentações')}><Text style={styles.link}>Ver todas</Text></Pressable></View>
            <View style={styles.transactions}>
              {selectedTransactions.slice(0,3).map(i=>(
                <View key={i.id} style={styles.transaction}>
                  <View style={[styles.txIcon,{backgroundColor:'#E7F2E9'}]}><Text style={styles.txIconText}>{i.icon}</Text></View>
                  <View style={styles.txInfo}><Text style={styles.txTitle}>{i.title}</Text><Text style={styles.txMeta}>{i.category} · {i.date}</Text></View>
                  <Text style={[styles.txAmount,i.amount>0&&styles.txPositive]}>{currency(i.amount)}</Text>
                </View>
              ))}
            </View>
          </> : tab==='Movimentações' ? <>
            <Text style={styles.pageTitle}>Movimentações</Text>
            <View style={styles.transactions}>
              {items.map(i=>(
                <View key={i.id} style={styles.transaction}>
                  <View style={[styles.txIcon,{backgroundColor:'#E7F2E9'}]}><Text style={styles.txIconText}>{i.icon}</Text></View>
                  <View style={styles.txInfo}><Text style={styles.txTitle}>{i.title}</Text><Text style={styles.txMeta}>{i.category} · {i.date}</Text></View>
                  <Text style={[styles.txAmount,i.amount>0&&styles.txPositive]}>{currency(i.amount)}</Text>
                </View>
              ))}
            </View>
          </> : tab==='Categorias' ? <>
            <Text style={styles.pageTitle}>Categorias</Text>
            <View style={styles.chips}>{categories.map(c=><View key={c} style={styles.chip}><Text style={styles.chipText}>{c}</Text></View>)}</View>
            <View style={styles.moneyInput}><TextInput value={newCat} onChangeText={setNewCat} placeholder="Nova categoria" style={styles.moneyField} /><Pressable onPress={addCategory}><Text style={styles.link}>Adicionar</Text></Pressable></View>
          </> : <>
            <Text style={styles.pageTitle}>Perfil</Text>
            <Text style={styles.pageSub}>{user?.name} · {user?.email}</Text>
            <Pressable style={styles.saveButton} onPress={handleScan}><Text style={styles.saveText}>Escanear nota (câmera)</Text></Pressable>
            <Pressable style={styles.saveButton} onPress={async()=>{await clearSession();setUser(null);setItems([]);setScreen('login');}}><Text style={styles.saveText}>Sair da conta</Text></Pressable>
            <Text style={styles.pageSub}>Seus dados ficam salvos neste aparelho.</Text>
          </>}
        </ScrollView>
        <Pressable style={[styles.fab, { bottom: 80 + bottomPad }]} onPress={()=>setModal(true)}><Text style={styles.fabText}>＋</Text></Pressable>
        {scanning && <View style={styles.loadingOverlay}><ActivityIndicator size="large" color={palette.green} /><Text style={styles.pageSub}>Lendo a nota...</Text></View>}
        <View style={[styles.tabBar, { height: 68 + bottomPad, paddingBottom: bottomPad }]}>
          {[['Início','⌂'],['Movimentações','⇄'],['Categorias','◔'],['Perfil','○']].map(([n,i])=>(
            <Pressable key={n} style={styles.tab} onPress={()=>setTab(n)}>
              <Text style={[styles.tabIcon,tab===n&&styles.tabSelected]}>{i}</Text>
              <Text style={[styles.tabLabel,tab===n&&styles.tabSelected]}>{n}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      <Modal visible={modal} transparent animationType="slide" onRequestClose={()=>setModal(false)}>
        <View style={styles.modalShade}><Pressable style={styles.dismissArea} onPress={()=>setModal(false)} /><View style={[styles.sheet, { paddingBottom: 24 + bottomPad }]}>
          <View style={styles.sheetHandle} /><View style={styles.sheetHeader}><Text style={styles.sheetTitle}>Novo lançamento</Text><Pressable onPress={()=>setModal(false)}><Text style={styles.close}>✕</Text></Pressable></View>
          <View style={styles.kindSwitch}>{['Despesa','Receita'].map(x=><Pressable key={x} onPress={()=>setKind(x)} style={[styles.kindOption,kind===x&&styles.kindActive]}><Text style={[styles.kindText,kind===x&&styles.kindTextActive]}>{x}</Text></Pressable>)}</View>
          <Text style={styles.inputLabel}>DESCRIÇÃO</Text><TextInput value={title} onChangeText={setTitle} style={styles.input} />
          <Text style={styles.inputLabel}>VALOR</Text><View style={styles.moneyInput}><Text style={styles.currencyPrefix}>R$</Text><TextInput value={value} onChangeText={setValue} keyboardType="decimal-pad" style={styles.moneyField} /></View>
          <Text style={styles.inputLabel}>CATEGORIA</Text><View style={styles.chips}>{categories.map(x=><Pressable key={x} onPress={()=>setCategory(x)} style={[styles.chip,category===x&&styles.chipActive]}><Text style={[styles.chipText,category===x&&styles.chipTextActive]}>{x}</Text></Pressable>)}</View>
          <Pressable style={styles.saveButton} onPress={addItem}><Text style={styles.saveText}>Salvar</Text></Pressable>
        </View></View>
      </Modal>
      {!!toast && <View style={[styles.toast, { bottom: 80 + bottomPad }]}><Text style={styles.toastText}>{toast}</Text></View>}
      <Modal visible={scanModal} transparent animationType="slide" onRequestClose={()=>setScanModal(false)}>
        <View style={styles.modalShade}><Pressable style={styles.dismissArea} onPress={()=>setScanModal(false)} /><View style={[styles.sheet, { paddingBottom: 24 + bottomPad }]}>
          <View style={styles.sheetHandle} /><View style={styles.sheetHeader}><Text style={styles.sheetTitle}>Itens da nota</Text><Pressable onPress={()=>setScanModal(false)}><Text style={styles.close}>✕</Text></Pressable></View>
          <FlatList data={scannedItems} keyExtractor={i=>i.id} style={{maxHeight:300}} renderItem={({item})=>(
            <Pressable onPress={()=>setScannedItems(prev=>prev.map(x=>x.id===item.id?{...x,selected:!x.selected}:x))} style={[styles.categoryRow, !item.selected && {opacity:0.4}]}>
              <View style={[styles.categoryIcon,{backgroundColor:'#EAF3EA'}]}><Text>🛒</Text></View>
              <View style={{flex:1}}>
                <Text style={styles.rowTitle}>{item.title}</Text>
                <Text style={styles.rowSub}>{item.category}</Text>
              </View>
              <Text style={styles.rowValue}>{currency(-item.amount)}</Text>
            </Pressable>
          )} />
          <Pressable style={styles.saveButton} onPress={saveScannedItems}><Text style={styles.saveText}>Salvar selecionados</Text></Pressable>
        </View></View>
      </Modal>
    </SafeAreaView>
  );

  if (Platform.OS === 'web') {
    return (
      <View style={styles.webStage}>
        <View style={styles.phoneFrame}>{content}</View>
      </View>
    );
  }

  return content;
}

export default function App() {
  return (
    <SQLiteProvider databaseName="economiza.db" onInit={async (db) => {
      await db.execAsync('CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, pass_hash TEXT NOT NULL);');
      await db.execAsync('CREATE TABLE IF NOT EXISTS transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, title TEXT NOT NULL, category TEXT NOT NULL, date TEXT NOT NULL, amount REAL NOT NULL, FOREIGN KEY(user_id) REFERENCES users(id));');
      await db.execAsync('CREATE TABLE IF NOT EXISTS categories (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, UNIQUE(user_id,name));');
      await db.execAsync(`INSERT OR IGNORE INTO categories (user_id,name) VALUES (0,'Alimentação'),(0,'Transporte'),(0,'Moradia'),(0,'Assinaturas'),(0,'Outros');`);
    }}>
      <AppInner />
    </SQLiteProvider>
  );
}

const styles = StyleSheet.create({
  webStage:{flex:1,backgroundColor:'#1E2422',alignItems:'center',justifyContent:'center',padding:12},
  phoneFrame:{width:390,height:800,maxWidth:'100%',maxHeight:'100%',borderRadius:36,overflow:'hidden',borderWidth:8,borderColor:'#111614',backgroundColor:palette.paper},
  safe:{flex:1,backgroundColor:palette.paper},screen:{flex:1,backgroundColor:palette.paper},content:{paddingHorizontal:22,paddingTop:12,paddingBottom:112,gap:20},
  topline:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',marginBottom:2},eyebrow:{color:palette.muted,fontSize:9,fontWeight:'700',letterSpacing:1.1},greeting:{marginTop:5,color:palette.ink,fontSize:23,fontWeight:'800',letterSpacing:-0.8},avatar:{width:42,height:42,borderRadius:15,backgroundColor:palette.lime,justifyContent:'center',alignItems:'center'},avatarText:{color:palette.ink,fontWeight:'800',fontSize:16},
  monthCard:{marginHorizontal:-22,marginTop:-12,marginBottom:-2,backgroundColor:'#12B866',borderBottomLeftRadius:38,borderBottomRightRadius:38,paddingHorizontal:28,paddingTop:24,paddingBottom:27},monthTop:{flexDirection:'row',justifyContent:'space-between',alignItems:'center'},monthLabel:{color:'#E4FFF0',fontSize:12,fontWeight:'700',letterSpacing:0.4},periodPill:{flexDirection:'row',alignItems:'center',gap:2,backgroundColor:'#FFFFFF30',borderRadius:18,padding:3},periodActive:{backgroundColor:'white',color:'#169957',fontSize:9,fontWeight:'800',overflow:'hidden',borderRadius:14,paddingHorizontal:10,paddingVertical:6},periodInactive:{color:'white',fontSize:9,fontWeight:'700',paddingHorizontal:7},monthAmount:{color:'white',fontSize:39,fontWeight:'800',letterSpacing:-1.2,marginTop:15},monthNote:{color:'#D6F8E6',fontSize:11,marginTop:7},categorySubtitle:{color:palette.muted,fontSize:11,marginTop:3},categoryCard:{backgroundColor:palette.white,borderRadius:23,paddingHorizontal:16,paddingVertical:15,borderWidth:1,borderColor:palette.line,gap:13},categoryRow:{flexDirection:'row',alignItems:'center',gap:11,minHeight:47},categoryIcon:{width:40,height:42,borderRadius:12,alignItems:'center',justifyContent:'center'},categoryDetails:{flex:1,gap:7},categoryLine:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',gap:5},categoryName:{color:palette.ink,fontSize:12,fontWeight:'700',flex:1},categoryValue:{color:palette.ink,fontSize:11,fontWeight:'800'},progressTrack:{height:6,backgroundColor:'#E9E9EB',borderRadius:5,overflow:'hidden'},progressFill:{height:6,borderRadius:5},emptyCategories:{color:palette.muted,fontSize:12,paddingVertical:12},
  balanceCard:{backgroundColor:palette.navy,borderRadius:22,padding:20,minHeight:120},balanceLabel:{color:'#B8CCC1',fontSize:9,letterSpacing:1.3,fontWeight:'700'},balance:{color:'#F8FAF4',fontSize:32,fontWeight:'800',letterSpacing:-1,marginTop:10},balanceFoot:{flexDirection:'row',alignItems:'center',gap:30,marginTop:18},miniLabel:{color:'#A9BDB2',fontSize:8,letterSpacing:1,fontWeight:'700',marginBottom:5},income:{color:'#D9F28B',fontSize:11,fontWeight:'700'},outgo:{color:'#F5D4C8',fontSize:11,fontWeight:'700'},
  sectionHead:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',marginBottom:-9},sectionTitle:{color:palette.ink,fontSize:16,fontWeight:'800',letterSpacing:-0.3},link:{color:palette.green,fontSize:10,fontWeight:'700'},transactions:{backgroundColor:palette.white,borderRadius:17,paddingHorizontal:13,borderWidth:1,borderColor:palette.line},transaction:{minHeight:64,flexDirection:'row',alignItems:'center',gap:10,borderBottomWidth:1,borderBottomColor:palette.line},txIcon:{width:37,height:37,borderRadius:13,alignItems:'center',justifyContent:'center'},txIconText:{color:palette.ink,fontSize:14,fontWeight:'800'},txInfo:{flex:1,minWidth:0,gap:4},txTitle:{color:palette.ink,fontSize:11,fontWeight:'700'},txMeta:{color:palette.muted,fontSize:9},txAmount:{color:palette.ink,fontSize:11,fontWeight:'800'},txPositive:{color:palette.green},
  fab:{position:'absolute',right:22,bottom:83,width:53,height:53,borderRadius:19,backgroundColor:palette.green,justifyContent:'center',alignItems:'center',elevation:6},fabText:{color:'white',fontSize:27,lineHeight:31,fontWeight:'400'},tabBar:{position:'absolute',left:0,right:0,bottom:0,height:72,backgroundColor:palette.white,borderTopWidth:1,borderTopColor:palette.line,flexDirection:'row',justifyContent:'space-around',alignItems:'center',paddingBottom:5},tab:{minWidth:63,alignItems:'center',justifyContent:'center',gap:3},tabIcon:{color:'#A3ADA7',fontSize:20,height:24},tabLabel:{color:'#929D96',fontSize:8,fontWeight:'600'},tabSelected:{color:palette.green,fontWeight:'800'},
  pageTitle:{color:palette.ink,fontSize:26,fontWeight:'800',letterSpacing:-0.8,marginTop:7},pageSub:{color:palette.muted,fontSize:12,marginTop:-14},search:{flexDirection:'row',alignItems:'center',gap:8,backgroundColor:palette.white,borderRadius:13,borderWidth:1,borderColor:palette.line,paddingHorizontal:12,height:44},searchIcon:{color:palette.muted,fontSize:22},searchInput:{flex:1,minWidth:0,color:palette.ink,fontSize:12},chips:{flexDirection:'row',flexWrap:'wrap',gap:7},chip:{borderRadius:20,borderWidth:1,borderColor:palette.line,paddingHorizontal:12,paddingVertical:7,backgroundColor:palette.white},chipActive:{backgroundColor:palette.green,borderColor:palette.green},chipText:{color:palette.muted,fontSize:10,fontWeight:'600'},chipTextActive:{color:'white'},dayLabel:{color:palette.muted,fontSize:9,letterSpacing:1,fontWeight:'700',marginBottom:-13},
  inputLabel:{color:palette.muted,fontSize:9,fontWeight:'700',letterSpacing:1,marginTop:2},input:{height:44,backgroundColor:palette.white,borderRadius:11,borderWidth:1,borderColor:palette.line,paddingHorizontal:12,color:palette.ink,fontSize:12},moneyInput:{height:47,flexDirection:'row',alignItems:'center',backgroundColor:palette.white,borderRadius:11,borderWidth:1,borderColor:palette.line,paddingHorizontal:12},currencyPrefix:{color:palette.muted,fontSize:14,fontWeight:'700'},moneyField:{flex:1,color:palette.ink,fontSize:18,fontWeight:'800',paddingLeft:10},saveButton:{height:49,borderRadius:14,backgroundColor:palette.green,justifyContent:'center',alignItems:'center',marginTop:3},saveText:{color:'white',fontSize:12,fontWeight:'800'},
  modalShade:{flex:1,justifyContent:'flex-end',backgroundColor:'#11251D80'},dismissArea:{flex:1},sheet:{backgroundColor:palette.paper,borderTopLeftRadius:25,borderTopRightRadius:25,paddingHorizontal:22,paddingTop:10,paddingBottom:30,gap:12},sheetHandle:{alignSelf:'center',width:36,height:4,borderRadius:3,backgroundColor:'#CCD4CD',marginBottom:2},sheetHeader:{flexDirection:'row',justifyContent:'space-between',alignItems:'center'},sheetTitle:{color:palette.ink,fontSize:19,fontWeight:'800'},close:{color:palette.muted,fontSize:16,padding:5},kindSwitch:{flexDirection:'row',backgroundColor:'#E8ECE5',borderRadius:12,padding:3},kindOption:{flex:1,alignItems:'center',paddingVertical:9,borderRadius:9},kindActive:{backgroundColor:palette.white},kindText:{color:palette.muted,fontSize:11,fontWeight:'600'},kindTextActive:{color:palette.green,fontWeight:'800'},
  loadingOverlay:{...StyleSheet.absoluteFillObject,backgroundColor:'#FFFFFFD9',alignItems:'center',justifyContent:'center',zIndex:10},
  rowTitle:{color:palette.ink,fontSize:13,fontWeight:'700'},rowSub:{color:palette.muted,fontSize:11,marginTop:3},rowValue:{color:palette.ink,fontSize:12,fontWeight:'800'},
  toast:{position:'absolute',bottom:83,alignSelf:'center',backgroundColor:palette.ink,paddingHorizontal:17,paddingVertical:11,borderRadius:12},toastText:{color:'white',fontSize:11,fontWeight:'600'},
});