import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();
const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

export async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      email VARCHAR(150) UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role VARCHAR(20) DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
      created_at TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS matches (
      id VARCHAR(50) PRIMARY KEY,
      title VARCHAR(150) NOT NULL,
      team_a VARCHAR(50) NOT NULL,
      team_b VARCHAR(50) NOT NULL,
      status VARCHAR(20) DEFAULT 'live',
      current_innings INT DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS balls (
      id SERIAL PRIMARY KEY,
      match_id VARCHAR(50) REFERENCES matches(id) ON DELETE CASCADE,
      seq INT NOT NULL,
      innings INT NOT NULL DEFAULT 1,
      over_num INT NOT NULL,
      ball_in_over INT NOT NULL,
      legal_ball_count INT NOT NULL,
      batter VARCHAR(100) NOT NULL,
      bowler VARCHAR(100) NOT NULL,
      runs INT NOT NULL DEFAULT 0,
      extras INT NOT NULL DEFAULT 0,
      extra_type VARCHAR(20),
      is_wicket BOOLEAN DEFAULT FALSE,
      wicket_type VARCHAR(50),
      commentary TEXT,
      total_runs INT NOT NULL,
      total_wickets INT NOT NULL,
      created_at TIMESTAMP DEFAULT NOW(),
      UNIQUE(match_id, seq)
    );

    CREATE TABLE IF NOT EXISTS predictions (
      id SERIAL PRIMARY KEY,
      user_id INT REFERENCES users(id) ON DELETE CASCADE,
      match_id VARCHAR(50) REFERENCES matches(id) ON DELETE CASCADE,
      innings INT NOT NULL,
      over_num INT NOT NULL,
      bucket VARCHAR(10) NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
      points_awarded INT DEFAULT 0,
      scored BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMP DEFAULT NOW(),
      UNIQUE(user_id, match_id, innings, over_num)
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id SERIAL PRIMARY KEY,
      match_id VARCHAR(50) REFERENCES matches(id) ON DELETE CASCADE,
      user_id INT REFERENCES users(id) ON DELETE CASCADE,
      user_name VARCHAR(100) NOT NULL,
      text TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT NOW()
    );

    INSERT INTO matches (id, title, team_a, team_b, status)
    VALUES ('demo', 'India vs Australia - Live T20', 'IND', 'AUS', 'live')
    ON CONFLICT (id) DO NOTHING;
  `);
  console.log('✅ Database tables verified & demo match ready.');
}