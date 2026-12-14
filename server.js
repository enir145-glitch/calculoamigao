const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const path = require('path');
const { MongoClient } = require('mongodb');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// Serve os arquivos estáticos (ex: index.html na raiz ou na pasta public)
app.use(express.static(__dirname));
app.use(express.static(path.join(__dirname, 'public')));

// ============================================================================
// CONEXÃO COM O MONGODB (NUVEM / ATLAS)
// Cole abaixo o seu link externo de conexão do MongoDB (ou configure MONGODB_URI)
// Exemplo: "mongodb+srv://<usuario>:<senha>@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority"
// ============================================================================
const MONGO_URI = process.env.MONGODB_URI || 'mongodb+srv://contador:contador123@cluster0.m7g5y19.mongodb.net/';

const DB_NAME = process.env.DB_NAME || 'amicao_horarios_db';

let db;
let acessosCollection;

async function conectarMongoDB() {
  if (!MONGO_URI || MONGO_URI === 'COLE_AQUI_O_SEU_LINK_EXTERNO_DO_MONGODB') {
    throw new Error('Configure o link externo do MongoDB em MONGO_URI antes de iniciar o servidor.');
  }

  const client = new MongoClient(MONGO_URI);
  await client.connect();

  db = client.db(DB_NAME);
  acessosCollection = db.collection('acessos_diarios');

  // Garante 1 registro único por dispositivo (deviceId) em cada dia (dataKey)
  await acessosCollection.createIndex({ dataKey: 1, deviceId: 1 }, { unique: true });

  console.log('Conectado ao MongoDB com sucesso!');
}

// Gera a data atual no fuso de Brasília (YYYY-MM-DD).
// Quando vira 00:00 no fuso America/Sao_Paulo, a chave muda e a contagem diária começa zerada.
function obterChaveDiaAtual() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

// Gera um hash estável para o dispositivo do dia
function gerarDeviceHash(req, clientDeviceId) {
  const ip =
    (req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
    req.socket?.remoteAddress ||
    'sem-ip';
  const userAgent = req.headers['user-agent'] || 'sem-ua';

  const idBase =
    typeof clientDeviceId === 'string' && clientDeviceId.trim().length > 0
      ? clientDeviceId.trim().slice(0, 128)
      : `${ip}|${userAgent}`;

  return crypto
    .createHash('sha256')
    .update(`${idBase}|${userAgent}`)
    .digest('hex');
}

// POST /api/acessos -> Registra o dispositivo no dia atual (se ainda não entrou hoje)
// e devolve o total de dispositivos únicos do dia.
app.post('/api/acessos', async (req, res) => {
  try {
    if (!acessosCollection) {
      return res.status(503).json({ ok: false, error: 'MongoDB ainda não conectado.' });
    }

    const dataKey = obterChaveDiaAtual();
    const deviceId = gerarDeviceHash(req, req.body?.deviceId);
    const agora = new Date();

    await acessosCollection.updateOne(
      { dataKey, deviceId },
      {
        $setOnInsert: {
          dataKey,
          deviceId,
          primeiroAcessoEm: agora
        },
        $set: {
          ultimoAcessoEm: agora
        }
      },
      { upsert: true }
    );

    const totalAcessosHoje = await acessosCollection.countDocuments({ dataKey });

    return res.json({
      ok: true,
      data: dataKey,
      totalAcessosHoje
    });
  } catch (err) {
    console.error('Erro em POST /api/acessos:', err);
    return res.status(500).json({ ok: false, error: 'Erro ao salvar acesso no MongoDB.' });
  }
});

// GET /api/acessos -> Apenas consulta o total de acessos únicos do dia atual
// (usado ao clicar no botão de acessos lá embaixo, sem inflar a contagem)
app.get('/api/acessos', async (req, res) => {
  try {
    if (!acessosCollection) {
      return res.status(503).json({ ok: false, error: 'MongoDB ainda não conectado.' });
    }

    const dataKey = obterChaveDiaAtual();
    const totalAcessosHoje = await acessosCollection.countDocuments({ dataKey });

    return res.json({
      ok: true,
      data: dataKey,
      totalAcessosHoje
    });
  } catch (err) {
    console.error('Erro em GET /api/acessos:', err);
    return res.status(500).json({ ok: false, error: 'Erro ao buscar acessos no MongoDB.' });
  }
});

conectarMongoDB()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Servidor rodando em http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Falha ao conectar no MongoDB:', err.message);
    process.exit(1);
  });
