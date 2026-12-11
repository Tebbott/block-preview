<?php
/**
 * Writes static copies of WordPress pages (private ones too) into <out>/src, with each custom block tagged data-qa.
 * Run by blockshots.mjs: php wp-render.php <wordpress-root> <out-folder> <page-id> [<page-id>...]
 * Local installs only: the copies are rendered as an administrator.
 */

if ( 'cli' !== PHP_SAPI ) {
	exit;
}
error_reporting( E_ERROR | E_PARSE );

$root = rtrim( str_replace( '\\', '/', (string) realpath( $argv[1] ) ), '/' );
$out  = str_replace( '\\', '/', (string) realpath( $argv[2] ) );
$ids  = array_map( 'intval', array_slice( $argv, 3 ) );

if ( ! is_file( "$root/wp-load.php" ) ) {
	exit( "No wp-load.php in $root\n" );
}
if ( 0 !== stripos( $out . '/', $root . '/' ) ) {
	exit( "The out folder must be inside the WordPress folder, so the copies load over the local web server.\n" );
}
if ( ! is_dir( "$out/src" ) ) {
	mkdir( "$out/src" );
}

// One page per PHP process: WordPress renders a single main query per request.
if ( count( $ids ) > 1 ) {
	$pages = array();
	$base  = '';
	foreach ( $ids as $id ) {
		$ini  = php_ini_loaded_file();
		$cmd  = escapeshellarg( PHP_BINARY ) . ( $ini ? ' -c ' . escapeshellarg( $ini ) : '' );
		$cmd .= ' ' . escapeshellarg( __FILE__ ) . ' ' . escapeshellarg( $root ) . ' ' . escapeshellarg( $out ) . ' ' . $id;
		$text = (string) shell_exec( $cmd );
		if ( ! preg_match( '/^BLOCKSHOTS (.+)$/m', $text, $m ) ) {
			exit( $text );
		}
		$one     = json_decode( $m[1], true );
		$base    = $one['base'];
		$pages[] = $one['pages'][0];
	}
	echo 'BLOCKSHOTS ' . json_encode( array( 'base' => $base, 'pages' => $pages ) ) . "\n";
	exit;
}

$id      = $ids[0];
$host    = getenv( 'BLOCKSHOTS_HOST' ) ? getenv( 'BLOCKSHOTS_HOST' ) : 'localhost';
$_SERVER = array_merge( $_SERVER, array( 'HTTP_HOST' => $host, 'REQUEST_URI' => '/?page_id=' . $id, 'REQUEST_METHOD' => 'GET', 'SERVER_PROTOCOL' => 'HTTP/1.1' ) );
$_GET['page_id'] = $id;
define( 'WP_USE_THEMES', true );
require "$root/wp-load.php";

$site = (string) parse_url( home_url(), PHP_URL_HOST );
if ( ! preg_match( '/^(localhost|127\.0\.0\.1|\[::1\])$|\.(test|local|localhost)$/', $site ) ) {
	exit( "Refusing to run: $site is not a local site.\n" );
}
$post = get_post( $id );
if ( ! $post ) {
	exit( "There is no page with ID $id\n" );
}

wp_set_current_user( get_users( array( 'role' => 'administrator', 'number' => 1, 'fields' => 'ID' ) )[0] );
add_filter( 'show_admin_bar', '__return_false' );
add_filter( 'redirect_canonical', '__return_false' );
add_filter(
	'render_block',
	function ( $html, $block ) {
		$name = (string) $block['blockName'];
		if ( '' === $name || 0 === strpos( $name, 'core/' ) || '' === trim( $html ) ) {
			return $html;
		}
		$short = substr( $name, strpos( $name, '/' ) + 1 );
		return preg_replace( '/<(?!style|script)([a-z][a-z0-9-]*)(?=[\s>\/])/i', '<$1 data-qa="' . esc_attr( $short ) . '"', $html, 1 );
	},
	99,
	2
);

wp( array( 'page_id' => $id, 'post_type' => $post->post_type ) );
ob_start();
require ABSPATH . WPINC . '/template-loader.php';
file_put_contents( "$out/src/$id.html", ob_get_clean() );

$base = home_url( substr( $out, strlen( $root ) ) . '/' );
echo 'BLOCKSHOTS ' . json_encode(
	array(
		'base'  => $base,
		'pages' => array(
			array(
				'name' => html_entity_decode( wp_strip_all_tags( $post->post_title ), ENT_QUOTES, 'UTF-8' ),
				'url'  => $base . "src/$id.html",
			),
		),
	)
) . "\n";
