import { Column, DataType, Model, PrimaryKey, Table } from 'sequelize-typescript';

/**
 * Requisições COM token (as que gastam cota da brapi) da coleta de dados de
 * mercado, por dia BRT e tipo (T-125b2, dono: `market-data-core`). O teto
 * mensal e o orçamento diário do backfill leem daqui. Global, sem `user_id`.
 */
@Table({ tableName: 'brapi_usage', underscored: true, timestamps: false })
export class BrapiUsage extends Model {
  @PrimaryKey
  @Column({ type: DataType.DATEONLY, allowNull: false })
  declare usageDate: string;

  @PrimaryKey
  @Column({ type: DataType.ENUM('index', 'priority', 'universe', 'chart'), allowNull: false })
  declare kind: 'index' | 'priority' | 'universe' | 'chart';

  @Column({ type: DataType.INTEGER, allowNull: false })
  declare requests: number;
}
