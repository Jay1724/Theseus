CREATE TABLE accounts (
  account_no VARCHAR(20) PRIMARY KEY,
  balance NUMERIC(13, 2) NOT NULL,
  tier CHAR(1) NOT NULL
);

CREATE TABLE payments (
  idempotency_key VARCHAR(64) PRIMARY KEY,
  account_no VARCHAR(20) NOT NULL REFERENCES accounts(account_no),
  amount NUMERIC(13, 2) NOT NULL,
  status VARCHAR(16) NOT NULL
);
