import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const filePath = path.resolve(process.env.CHAT_STORE_FILE || './data/chat-history.json');
const connectionString = process.env.AZURE_SQL_CONNECTION_STRING;
let poolPromise;
let localState;

function sqlPool() {
  if (!poolPromise) {
    poolPromise = import('mssql').then(async ({ default: sql }) => {
      const pool = await sql.connect(connectionString);
      await pool.request().query(`
        IF OBJECT_ID('dbo.ChatMessages', 'U') IS NULL
        CREATE TABLE dbo.ChatMessages (
          id BIGINT IDENTITY(1,1) PRIMARY KEY,
          agent_id NVARCHAR(100) NOT NULL,
          user_id NVARCHAR(200) NOT NULL,
          role NVARCHAR(20) NOT NULL,
          content NVARCHAR(MAX) NOT NULL,
          created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
        );
        IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ChatMessages_AgentUserId')
        CREATE INDEX IX_ChatMessages_AgentUserId ON dbo.ChatMessages(agent_id, user_id, id);
      `);
      return { sql, pool };
    });
  }
  return poolPromise;
}

async function readLocal() {
  if (localState) return localState;
  try {
    localState = JSON.parse(await readFile(filePath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    localState = { messages: [] };
  }
  return localState;
}

async function writeLocal(state) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.tmp`;
  await writeFile(temporaryPath, JSON.stringify(state, null, 2), 'utf8');
  const { rename } = await import('node:fs/promises');
  await rename(temporaryPath, filePath);
}

export async function getHistory(agentId, userId, limit = 10) {
  if (connectionString) {
    const { sql, pool } = await sqlPool();
    const result = await pool.request()
      .input('agentId', sql.NVarChar(100), agentId)
      .input('userId', sql.NVarChar(200), userId)
      .input('limit', sql.Int, limit)
      .query('SELECT TOP (@limit) role, content FROM dbo.ChatMessages WHERE agent_id = @agentId AND user_id = @userId ORDER BY id DESC');
    return result.recordset.reverse();
  }
  const state = await readLocal();
  return state.messages.filter((item) => item.agentId === agentId && item.userId === userId)
    .slice(-limit).map(({ role, content }) => ({ role, content }));
}

export async function saveTurn(agentId, userId, prompt, reply) {
  if (connectionString) {
    const { sql, pool } = await sqlPool();
    for (const [role, content] of [['user', prompt], ['assistant', reply]]) {
      await pool.request()
        .input('agentId', sql.NVarChar(100), agentId)
        .input('userId', sql.NVarChar(200), userId)
        .input('role', sql.NVarChar(20), role)
        .input('content', sql.NVarChar(sql.MAX), content)
        .query('INSERT dbo.ChatMessages (agent_id, user_id, role, content) VALUES (@agentId, @userId, @role, @content)');
    }
    return;
  }
  const state = await readLocal();
  state.messages.push(
    { agentId, userId, role: 'user', content: prompt, createdAt: new Date().toISOString() },
    { agentId, userId, role: 'assistant', content: reply, createdAt: new Date().toISOString() },
  );
  await writeLocal(state);
}
