import { Column, DataType, Model, PrimaryKey, Table } from 'sequelize-typescript';

/**
 * Universo do `/quote/list` da brapi por dia de pregão (T-125a, dono:
 * `market-data-core`). Global — sem `user_id`, como `quote_snapshots`.
 *
 * - **PK composta `(trade_date, ticker)`** — é o alvo do `ON CONFLICT` do
 *   upsert; sem `id` SERIAL.
 * - Números são `DOUBLE PRECISION` (o `REAL` do SQLite), **não** `MONEY`: é
 *   espelho do float da brapi, nunca somado em centavos, e `market_cap`/`volume`
 *   passam do teto de `NUMERIC(14,2)` em ativos grandes.
 * - `is_final` é `INTEGER` 0/1, não `BOOLEAN`: o upsert compara
 *   `market_daily.is_final = 0` com o mesmo texto nos dois bancos.
 * - `asset_type` é `TEXT` livre (vocabulário da brapi); `source` é ENUM.
 */
@Table({
  tableName: 'market_daily',
  underscored: true,
  timestamps: false,
  indexes: [{ name: 'idx_market_daily_ticker_date', fields: ['ticker', 'trade_date'] }],
})
export class MarketDaily extends Model {
  @PrimaryKey
  @Column({ type: DataType.DATEONLY, allowNull: false })
  declare tradeDate: string;

  @PrimaryKey
  @Column({ type: DataType.TEXT, allowNull: false })
  declare ticker: string;

  @Column({ type: DataType.DOUBLE, allowNull: false })
  declare close: number;

  @Column({ type: DataType.DOUBLE })
  declare changePct: number | null;

  @Column({ type: DataType.DOUBLE })
  declare volume: number | null;

  @Column({ type: DataType.DOUBLE })
  declare marketCap: number | null;

  @Column({ type: DataType.TEXT })
  declare assetType: string | null;

  @Column({ type: DataType.ENUM('list', 'history'), allowNull: false })
  declare source: 'list' | 'history';

  @Column({ type: DataType.INTEGER, allowNull: false })
  declare isFinal: number;

  @Column({ type: DataType.DATE, allowNull: false })
  declare capturedAt: Date;
}
