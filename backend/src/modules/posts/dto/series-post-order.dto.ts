import { ArrayUnique, IsArray, IsInt, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { CATALOG_NAME_MAX_LENGTH } from '../article-catalog';

export class SeriesPostOrderQuery {
  @IsString()
  @Matches(/^[^\s\u0000]+(?: [^\s\u0000]+)*$/u)
  @MaxLength(CATALOG_NAME_MAX_LENGTH)
  series: string;
}

export class UpdateSeriesPostOrderDto extends SeriesPostOrderQuery {
  @IsArray()
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(2147483647, { each: true })
  postIds: number[];

  @IsInt()
  @Min(0)
  @Max(2147483646)
  revision: number;
}
