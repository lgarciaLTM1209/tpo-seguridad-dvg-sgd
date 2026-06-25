CREATE TABLE IF NOT EXISTS documents (
  id uuid PRIMARY KEY,
  document_type text NOT NULL,
  letter text,
  point_of_sale text,
  document_number text,
  issue_date date,
  due_date date,
  issuer_name text,
  issuer_cuit text,
  recipient_name text,
  recipient_cuit text,
  amount numeric(14,2),
  currency text NOT NULL DEFAULT 'ARS',
  status text NOT NULL DEFAULT 'Registrado',
  storage_path text NOT NULL,
  original_filename text,
  source_url text,
  uploaded_by_name text,
  uploaded_by_cuit text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_documents_issue_date ON documents (issue_date DESC);
CREATE INDEX IF NOT EXISTS idx_documents_issuer_cuit ON documents (issuer_cuit);
CREATE INDEX IF NOT EXISTS idx_documents_recipient_cuit ON documents (recipient_cuit);
CREATE INDEX IF NOT EXISTS idx_documents_uploaded_by_cuit ON documents (uploaded_by_cuit);
