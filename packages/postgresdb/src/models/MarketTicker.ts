import { Column, DataType, Model, PrimaryKey, Table } from 'sequelize-typescript';

/**
 * Catálogo de ativos da B3 visto pela brapi (T-125a, dono: `market-data-core`):
 * nome, setor e tipo. Global, chaveado pelo ticker; upsert sempre (a última
 * coleta vence).
 */
@Table({ tableName: 'market_tickers', underscored: true, timestamps: false })
export class MarketTicker extends Model {
  @PrimaryKey
  @Column({ type: DataType.TEXT })
  declare ticker: string;

  @Column({ type: DataType.TEXT })
  declare name: string | null;

  @Column({ type: DataType.TEXT })
  declare sector: string | null;

  @Column({ type: DataType.TEXT })
  declare subsector: string | null;

  @Column({ type: DataType.TEXT })
  declare assetType: string | null;

  @Column({ type: DataType.TEXT })
  declare subType: string | null;

  @Column({ type: DataType.DATE, allowNull: false })
  declare updatedAt: Date;
}
