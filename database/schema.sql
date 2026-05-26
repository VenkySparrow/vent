-- IHA FinOps SaaS — MySQL schema
-- Run once against a fresh database:
--   mysql -u root -p iha_finops < schema.sql

-- ── customers ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS customers (
    id         CHAR(36)     NOT NULL PRIMARY KEY,
    name       VARCHAR(120) NOT NULL,
    slug       VARCHAR(60)  NOT NULL UNIQUE,
    plan       VARCHAR(20)  NOT NULL DEFAULT 'starter',
    is_active  TINYINT(1)   NOT NULL DEFAULT 1,
    created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME     ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ── users ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
    id             CHAR(36)     NOT NULL PRIMARY KEY,
    customer_id    CHAR(36)     NOT NULL,
    email          VARCHAR(255) NOT NULL UNIQUE,
    password_hash  VARCHAR(255) NOT NULL,
    full_name      VARCHAR(120),
    role           VARCHAR(20)  NOT NULL DEFAULT 'member',
    is_active      TINYINT(1)   NOT NULL DEFAULT 1,
    last_login_at  DATETIME,
    created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_users_customer (customer_id),
    FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ── aws_accounts ──────────────────────────────────────────────
-- access_type = 'key'  → uses access_key + secret_key
-- access_type = 'role' → uses role_arn (+ optional external_id),
--                        server assumes the role via sts:AssumeRole
CREATE TABLE IF NOT EXISTS aws_accounts (
    id             CHAR(36)                   NOT NULL PRIMARY KEY,
    customer_id    CHAR(36)                   NOT NULL,
    label          VARCHAR(80)                NOT NULL,
    access_type    ENUM('key','role')         NOT NULL DEFAULT 'key',
    -- Access Key credentials (access_type = 'key')
    access_key     VARCHAR(128),
    secret_key     VARCHAR(255),
    -- IAM Role credentials (access_type = 'role')
    role_arn       VARCHAR(255),
    external_id    VARCHAR(255),
    -- Common
    region         VARCHAR(30)                NOT NULL DEFAULT 'ap-south-1',
    account_id     VARCHAR(20),
    is_active      TINYINT(1)                 NOT NULL DEFAULT 1,
    last_synced_at DATETIME,
    sync_status    VARCHAR(20)                NOT NULL DEFAULT 'never',
    sync_error     TEXT,
    created_at     DATETIME                   NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_aws_accounts_customer (customer_id),
    UNIQUE KEY uq_customer_account_label (customer_id, label),
    FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ── servers ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS servers (
    id             CHAR(36)       NOT NULL PRIMARY KEY,
    customer_id    CHAR(36)       NOT NULL,
    aws_account_id CHAR(36),
    account_label  VARCHAR(80),
    instance_id    VARCHAR(50)    NOT NULL,
    name           VARCHAR(120),
    ip_address     VARCHAR(45),
    spec           VARCHAR(80),
    ebs            VARCHAR(80),
    os             VARCHAR(80),
    region         VARCHAR(40),
    type           VARCHAR(20),
    category       VARCHAR(80),
    domain         VARCHAR(160),
    monthly_cost   DECIMAL(10,2)  DEFAULT 0,
    state          VARCHAR(20),
    raw_tags       JSON,
    snapshot_date  DATE           NOT NULL,
    created_at     DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_servers_customer_date (customer_id, snapshot_date),
    INDEX idx_servers_account (aws_account_id),
    UNIQUE KEY uq_server_snapshot (customer_id, instance_id, snapshot_date),
    FOREIGN KEY (customer_id)    REFERENCES customers(id)    ON DELETE CASCADE,
    FOREIGN KEY (aws_account_id) REFERENCES aws_accounts(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ── monthly_bills ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS monthly_bills (
    id              CHAR(36)      NOT NULL PRIMARY KEY,
    customer_id     CHAR(36)      NOT NULL,
    aws_account_id  CHAR(36),
    account_label   VARCHAR(80),
    month           SMALLINT      NOT NULL,
    year            SMALLINT      NOT NULL,
    services        JSON,
    total           DECIMAL(12,2),
    credits_applied DECIMAL(12,2) DEFAULT 0,
    net_total       DECIMAL(12,2),
    synced_at       DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_bills_customer (customer_id, year, month),
    UNIQUE KEY uq_bill_account_month (customer_id, aws_account_id, month, year),
    FOREIGN KEY (customer_id)    REFERENCES customers(id)    ON DELETE CASCADE,
    FOREIGN KEY (aws_account_id) REFERENCES aws_accounts(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ── deleted_servers ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS deleted_servers (
    id                   CHAR(36)      NOT NULL PRIMARY KEY,
    customer_id          CHAR(36)      NOT NULL,
    aws_account_id       CHAR(36),
    account_label        VARCHAR(80),
    original_instance_id VARCHAR(50),
    name                 VARCHAR(120),
    ip_address           VARCHAR(45),
    spec                 VARCHAR(80),
    os                   VARCHAR(80),
    region               VARCHAR(40),
    type                 VARCHAR(20),
    monthly_cost         DECIMAL(10,2),
    state                VARCHAR(20),
    server_data          JSON,
    deleted_by           CHAR(36),
    deleted_at           DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    is_permanent         TINYINT(1)    NOT NULL DEFAULT 0,
    INDEX idx_deleted_customer (customer_id),
    FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE,
    FOREIGN KEY (deleted_by)  REFERENCES users(id)     ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
