const { createCapacityGate, integerSetting } = require("./capacity");

function poolCapacity(env = process.env) {
  return {
    slots: integerSetting(env.DB_CONNECTION_LIMIT, 10, 1, 25),
    queueLimit: integerSetting(env.DB_QUEUE_LIMIT, 16, 0, 100),
    waitMs: integerSetting(env.DB_QUEUE_WAIT_MS, 2000, 100, 8000),
    connectTimeout: integerSetting(env.DB_CONNECT_TIMEOUT_MS, 5000, 100, 15000),
  };
}

function guardPool(pool, { slots, queueLimit, waitMs, metric }) {
  const acquire = createCapacityGate({ slots, queueLimit, waitMs, resource: "DB_POOL", metric });

  async function getConnection() {
    const releaseCapacity = await acquire();
    try {
      const connection = await pool.getConnection();
      const release = connection.release.bind(connection);
      let leased = true;
      connection.release = () => {
        if (!leased) return;
        leased = false;
        try { release(); }
        finally { releaseCapacity(); }
      };
      return connection;
    } catch (error) {
      releaseCapacity();
      throw error;
    }
  }

  async function run(method, args) {
    const release = await acquire();
    try { return await pool[method](...args); }
    finally { release(); }
  }

  return {
    getConnection,
    query: (...args) => run("query", args),
    execute: (...args) => run("execute", args),
    end: () => pool.end(),
  };
}

module.exports = { guardPool, poolCapacity };
