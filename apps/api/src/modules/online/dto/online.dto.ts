import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { IsDecimalStr, Trim, TrimToUndefined } from '../../../common/validators';
import { BELT_MAX, BELT_MODES, type BeltMode } from '../shop-config';

const URLISH = /^(https?:\/\/|\/)[^\s]{1,990}$/;

// ------------------------------------------------------------------ thiết lập web bán hàng
export class WebCategoryDto {
  @ApiProperty() @IsUUID() id: string;
  @ApiPropertyOptional({ description: 'Ảnh đại diện riêng; bỏ trống = lấy ảnh hàng bán chạy' }) @IsOptional() @ValidateIf((_, v) => v !== null && v !== '') @Matches(URLISH, { message: 'Ảnh danh mục không hợp lệ' }) imageUrl?: string | null;
  @ApiPropertyOptional({ description: 'Tên hiện trên web; bỏ trống = tên danh mục' }) @IsOptional() @ValidateIf((_, v) => v !== null) @Trim() @IsString() @MaxLength(60, { message: 'Tên danh mục trên web tối đa 60 ký tự' }) name?: string | null;
}

export class UpdateShopConfigDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() enabled?: boolean;
  @ApiPropertyOptional({ description: 'Hiển thị giá hàng hóa trên web' }) @IsOptional() @IsBoolean() showPrice?: boolean;
  @ApiPropertyOptional({ description: 'Hiển thị giá Flash Sale trên web' }) @IsOptional() @IsBoolean() showFlashPrice?: boolean;
  @ApiPropertyOptional({ description: 'Bật Flash Sale trên web' }) @IsOptional() @IsBoolean() flashSaleEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() allowOrder?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() showStock?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() hideOutOfStock?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() onlyWithImage?: boolean;
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @Trim() @IsString() @MaxLength(200) shopName?: string | null;
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @Trim() @Matches(/^[0-9+().\s-]{0,30}$/, { message: 'Số hotline không hợp lệ' }) hotline?: string | null;
  @ApiPropertyOptional({ description: 'Số Zalo hoặc link zalo.me' }) @IsOptional() @ValidateIf((_, v) => v !== null) @Trim() @IsString() @MaxLength(200) zalo?: string | null;
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null && v !== '') @Trim() @Matches(URLISH, { message: 'Link Facebook phải bắt đầu bằng http(s)://' }) facebook?: string | null;
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @Trim() @IsString() @MaxLength(500) address?: string | null;
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @Trim() @IsString() @MaxLength(1000) intro?: string | null;
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null && v !== '') @Matches(URLISH, { message: 'Ảnh bìa không hợp lệ' }) bannerUrl?: string | null;
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null && v !== '') @Matches(URLISH, { message: 'Logo không hợp lệ' }) logoUrl?: string | null;
  @ApiPropertyOptional({ example: '#d6336c' }) @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'Màu chủ đạo dạng #RRGGBB' }) themeColor?: string;
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() branchId?: string | null;
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() warehouseId?: string | null;
  @ApiPropertyOptional({ type: [String], description: 'Kho tính còn hàng trên web (cộng tồn); rỗng = mọi kho' }) @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) stockWarehouseIds?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) hiddenCategoryIds?: string[];
  @ApiPropertyOptional({ type: [WebCategoryDto], description: 'Thứ tự, ảnh, tên danh mục trên web; rỗng = tự động' }) @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => WebCategoryDto) webCategories?: WebCategoryDto[];
  @ApiPropertyOptional({ description: 'Danh mục hiện theo thứ tự webCategories (false = nhiều hàng trước)' }) @IsOptional() @IsBoolean() customCategoryOrder?: boolean;
  @ApiPropertyOptional({ description: 'Hiện mục Combo trên web (khối trang chủ, ô Danh mục, thanh danh mục)' }) @IsOptional() @IsBoolean() showCombos?: boolean;
  @ApiPropertyOptional({ description: 'Tiêu đề khối combo (trống = "Combo ưu đãi")' }) @IsOptional() @ValidateIf((_, v) => v !== null) @Trim() @IsString() @MaxLength(60) comboTitle?: string | null;
  @ApiPropertyOptional({ description: 'Tên ô Combo (trống = "Combo")' }) @IsOptional() @ValidateIf((_, v) => v !== null) @Trim() @IsString() @MaxLength(30) comboLabel?: string | null;
  @ApiPropertyOptional({ description: 'Ảnh ô Combo (trống = biểu tượng hộp quà)' }) @IsOptional() @ValidateIf((_, v) => v !== null && v !== '') @Matches(URLISH, { message: 'Ảnh combo không hợp lệ' }) comboImageUrl?: string | null;
  @ApiPropertyOptional({ enum: BELT_MODES, description: 'Băng chuyền trang chủ: best = bán chạy, sale = chỉ hàng đang Flash Sale, manual = tự chọn' }) @IsOptional() @IsIn(BELT_MODES as unknown as string[], { message: 'Kiểu băng chuyền không hợp lệ' }) beltMode?: BeltMode;
  @ApiPropertyOptional({ type: [String], description: `Món tự chọn cho băng chuyền (tối đa ${BELT_MAX}, theo thứ tự)` }) @IsOptional() @IsArray() @ArrayMaxSize(BELT_MAX, { message: `Băng chuyền tối đa ${BELT_MAX} món` }) @IsUUID('all', { each: true }) beltProductIds?: string[];
  @ApiPropertyOptional({ description: 'Món đang Flash Sale lên đầu băng chuyền' }) @IsOptional() @IsBoolean() beltSaleFirst?: boolean;
}

// ------------------------------------------------------------------ Flash Sale (quản trị)
export class FlashSaleItemDto {
  @ApiProperty() @IsUUID() variantId: string;
  @ApiProperty({ example: '99000', description: 'Giá Flash Sale (thấp hơn giá bán)' }) @IsDecimalStr({ min: 0 }) salePrice: string;
  @ApiPropertyOptional({ description: 'Số suất; bỏ trống = không giới hạn' }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) @Max(1000000) quantityLimit?: number | null;
  @ApiPropertyOptional({ description: 'Tối đa mỗi đơn; bỏ trống = không giới hạn' }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) @Max(10000) perOrderLimit?: number | null;
}
export class SaveFlashSaleDto {
  @ApiProperty() @Trim() @IsString() @MinLength(1) @MaxLength(200) name: string;
  @ApiProperty() @IsISO8601() startsAt: string;
  @ApiProperty() @IsISO8601() endsAt: string;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @TrimToUndefined() @IsString() @MaxLength(500) note?: string;
  @ApiProperty({ type: [FlashSaleItemDto] }) @IsArray() @ArrayMinSize(1, { message: 'Chọn ít nhất 1 hàng hóa' }) @ArrayMaxSize(300) @ValidateNested({ each: true }) @Type(() => FlashSaleItemDto) items: FlashSaleItemDto[];
}
export class ToggleFlashSaleDto {
  @ApiProperty() @IsBoolean() isActive: boolean;
}
export class FlashSaleQueryDto {
  @ApiPropertyOptional({ enum: ['RUNNING', 'UPCOMING', 'ENDED', 'OFF'] }) @IsOptional() @IsIn(['RUNNING', 'UPCOMING', 'ENDED', 'OFF']) state?: string;
}

// ------------------------------------------------------------------ web bán hàng (công khai)
export class ShopProductsQueryDto {
  @ApiPropertyOptional() @IsOptional() @TrimToUndefined() @IsString() @MaxLength(100) search?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional({ enum: ['featured', 'best', 'new', 'name', 'price_asc', 'price_desc'] }) @IsOptional() @IsIn(['featured', 'best', 'new', 'name', 'price_asc', 'price_desc']) sort?: string;
  @ApiPropertyOptional({ description: '1 = chỉ hàng còn hàng và có ảnh (dải "Bán chạy", "Hàng mới về" ở trang chủ)' }) @IsOptional() @IsIn(['0', '1', 'true', 'false']) ready?: string;
  @ApiPropertyOptional({ description: 'Bỏ một hàng khỏi danh sách (hàng đang xem ở trang chi tiết)' }) @IsOptional() @IsUUID() exclude?: string;
  @ApiPropertyOptional({ enum: ['combo'], description: 'combo = chỉ hàng combo (khối / mục Combo trên web)' }) @IsOptional() @IsIn(['combo']) type?: string;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) page?: number;
  @ApiPropertyOptional({ default: 24 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(60) pageSize?: number;
}
export class ShopOrderLineDto {
  @ApiProperty() @IsUUID() variantId: string;
  @ApiProperty() @IsInt() @Min(1) @Max(999) quantity: number;
}
export class PlaceShopOrderDto {
  @ApiProperty({ description: 'Mã do trình duyệt sinh cho mỗi lần đặt (chống gửi trùng)' }) @IsUUID() clientRef: string;
  @ApiProperty() @Trim() @IsString() @MinLength(2, { message: 'Vui lòng nhập họ tên' }) @MaxLength(200) name: string;
  @ApiProperty() @Trim() @Matches(/^[0-9+().\s-]{9,20}$/, { message: 'Số điện thoại không hợp lệ' }) phone: string;
  @ApiProperty() @Trim() @IsString() @MinLength(5, { message: 'Vui lòng nhập địa chỉ nhận hàng' }) @MaxLength(500) address: string;
  @ApiPropertyOptional() @IsOptional() @TrimToUndefined() @IsString() @MaxLength(500) note?: string;
  @ApiProperty({ type: [ShopOrderLineDto] }) @IsArray() @ArrayMinSize(1, { message: 'Giỏ hàng trống' }) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => ShopOrderLineDto) lines: ShopOrderLineDto[];
  /** bẫy bot: ô ẩn, người thật để trống */
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) website?: string;
}
export class ShopOrderLookupDto {
  @ApiProperty() @Trim() @Matches(/^[0-9+().\s-]{9,20}$/, { message: 'Số điện thoại không hợp lệ' }) phone: string;
}
